import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChainError } from '../../src/shared/errors.mjs';
import { advertisedLifetime, fetchedLifetime } from '../../src/x402/svm/lifetime.mjs';

/**
 * The lifetime rule a payment is signed with (design: x402 §3.2). The seller's
 * advertised blockhash is the one its facilitator will have simulated against, so
 * it wins whenever it is a blockhash at all; the height that comes with it is not
 * part of the transaction and never decides whether the hint is used.
 */

const BLOCKHASH = 'GmZV1PjGTkMMLPpUEvZU5C9pZD8u2uomVLCGCF6QtBcg';
const OTHER = '29nq7pvtFL8EYfkuvbrx5S7AqfFAG2QKLQ2qRURcQsDc';

/** @param {Record<string, unknown>} [extra] */
function advertised(extra = {}) {
  return advertisedLifetime(extra);
}

test('an advertised blockhash is used, with the height the seller meant', () => {
  assert.deepEqual(advertised({ recentBlockhash: BLOCKHASH, lastValidBlockHeight: 900 }), {
    blockhash: BLOCKHASH,
    lastValidBlockHeight: 900n,
  });
  for (const [value, want] of [[900n, 900n], ['900', 900n], ['0', 0n], [0, 0n], [undefined, 0n]]) {
    assert.deepEqual(advertised({ recentBlockhash: BLOCKHASH, lastValidBlockHeight: value }),
      { blockhash: BLOCKHASH, lastValidBlockHeight: want }, String(value));
  }
});

test('a height that is not a number still leaves the blockhash standing', () => {
  const junk = [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, '9o0', '', ' ', null, {}, [], true];
  for (const value of junk) {
    assert.deepEqual(advertised({ recentBlockhash: BLOCKHASH, lastValidBlockHeight: value }),
      { blockhash: BLOCKHASH, lastValidBlockHeight: 0n }, String(value));
  }
});

test('a blockhash that is not one is no hint, whatever comes with it', () => {
  const junk = [
    undefined, null, '', 42, 'x'.repeat(88), 'not base58 0OIl', 'too-short', '1111111111111111111111111111111111111',
  ];
  for (const value of junk) {
    assert.equal(advertised({ recentBlockhash: value, lastValidBlockHeight: 900 }), null, String(value));
  }
});

test('the fallback is a read of our own, and its shape is checked', async () => {
  const reads = [];
  const getBlockhash = async () => {
    reads.push(1);
    return { blockhash: /** @type {import('@solana/kit').Blockhash} */ (OTHER), lastValidBlockHeight: 4321n };
  };
  const lifetime = await fetchedLifetime('testnet', getBlockhash);
  assert.deepEqual(lifetime, { blockhash: OTHER, lastValidBlockHeight: 4321n });
  assert.equal(reads.length, 1);
});

test('a read that answers with junk is a named network failure', async () => {
  const junk = [
    undefined,
    null,
    {},
    { blockhash: 'nope' },
    { blockhash: /** @type {import('@solana/kit').Blockhash} */ (OTHER), lastValidBlockHeight: -1n },
    { blockhash: /** @type {import('@solana/kit').Blockhash} */ (OTHER), lastValidBlockHeight: 'soon' },
  ];
  for (const value of junk) {
    const read = async () => /** @type {import('../../src/net/solana/rpc.mjs').LatestBlockhash} */ (value);
    await assert.rejects(() => fetchedLifetime('testnet', read), (error) => {
      assert.ok(error instanceof ChainError, String(error));
      assert.equal(error.reason, 'blockhash-unavailable');
      return true;
    }, String(value));
  }
});

test('a read that throws is named, and its own words are not repeated', async () => {
  const read = async () => {
    throw new Error('401 unauthorized at https://api.devnet.solana.com/?token=secret');
  };
  await assert.rejects(() => fetchedLifetime('testnet', read), (error) => {
    assert.ok(error instanceof ChainError, String(error));
    assert.equal(error.reason, 'blockhash-unavailable');
    assert.equal(String(error.message).includes('secret'), false);
    assert.equal(String(error.message).includes('api.devnet.solana.com'), false);
    assert.equal(String(error.message).includes('401'), false);
    return true;
  });
});
