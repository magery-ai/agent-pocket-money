import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { OfferRefused } from '../../src/shared/errors.mjs';
import { normalizeAddress as strictBase } from '../../src/net/base/keys.mjs';
import { normalizeAddress as strictSolana } from '../../src/net/solana/keys.mjs';
import {
  PAYMENT_REQUIRED, PAYMENT_RESPONSE, PAYMENT_SIGNATURE, decodeHeader, encodeHeader,
  pickHeader,
} from '../../src/x402/headers.mjs';
import { protocolAccepts, readOffer } from '../../src/x402/offer.mjs';

const EVM_SEPOLIA = 'eip155:84532';
const EVM_MAINNET = 'eip155:8453';
const SVM_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const USDC_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const SELLER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SPONSOR = 'So11111111111111111111111111111111111111112';
const MERCHANT = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';

/** Adapters whose address grammar is the real one, so a bad `payTo` cannot pass. */
const ADAPTERS = {
  base: { network: 'base', normalizeAddress: strictBase },
  solana: { network: 'solana', normalizeAddress: strictSolana },
};

/** @param {unknown} [over] */
function accept(over = {}) {
  return {
    scheme: 'exact',
    network: EVM_SEPOLIA,
    asset: USDC_SEPOLIA,
    amount: '50000',
    payTo: SELLER,
    maxTimeoutSeconds: 60,
    extra: { name: 'USDC', version: '2' },
    .../** @type {Record<string, unknown>} */ (over ?? {}),
  };
}

/** @param {unknown} accepts @param {Record<string, unknown>} [over] */
function offer(accepts, over = {}) {
  return {
    x402Version: 2,
    resource: { url: 'https://seller.test/premium', mimeType: 'application/json' },
    accepts,
    ...over,
  };
}

/** @param {unknown} [over] */
function svmAccept(over = {}) {
  return accept({
    network: SVM_DEVNET,
    asset: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
    payTo: MERCHANT,
    extra: { feePayer: SPONSOR, transactionVersions: [0] },
    .../** @type {Record<string, unknown>} */ (over ?? {}),
  });
}

/** @param {Record<string, unknown> | undefined} [over] */
function challenge(over = {}) {
  return { [PAYMENT_REQUIRED]: encodeHeader(offer([accept()], over)) };
}

test('the header names are the v2 ones and nothing else', () => {
  assert.equal(PAYMENT_REQUIRED, 'PAYMENT-REQUIRED');
  assert.equal(PAYMENT_SIGNATURE, 'PAYMENT-SIGNATURE');
  assert.equal(PAYMENT_RESPONSE, 'PAYMENT-RESPONSE');
});

test('encodeHeader and decodeHeader round-trip compact JSON as standard base64', () => {
  const value = { x402Version: 2, accepts: [accept()], nested: { b: 1, a: [1, 'two', null, true] } };
  const encoded = encodeHeader(value);
  assert.match(encoded, /^[A-Za-z0-9+/]*={0,2}$/);
  assert.equal(encoded.includes('\n'), false);
  assert.equal(encoded.includes('-'), false);
  assert.equal(encoded.includes('_'), false);
  assert.equal(Buffer.from(encoded, 'base64').toString('utf8').includes(' '), false);
  assert.deepEqual(decodeHeader(encoded), value);
  const unpadded = encoded.replace(/=+$/, '');
  assert.deepEqual(decodeHeader(unpadded), value, 'padding is optional, as in the v2 spec');
});

test('decodeHeader returns null for anything that is not a base64 JSON object', () => {
  for (const garbage of [
    '', '   ', 'not base64 !!', '!!', 'YWJjZA==', 'null', 'true', '42', '"a string"',
    Buffer.from('[1,2]').toString('base64'),
    Buffer.from('"just a string"').toString('base64'),
    Buffer.from('{"a":1,,}').toString('base64'),
    btoaUrl('{"v":"?????"}'),
  ]) {
    assert.equal(decodeHeader(garbage), null, JSON.stringify(garbage));
  }
  for (const notText of [undefined, null, 42, {}, [], Buffer.from('a')]) {
    assert.equal(decodeHeader(notText), null, String(notText));
  }
});

test('decodeHeader refuses an oversized header before decoding it', () => {
  const huge = encodeHeader({ x402Version: 2, accepts: [accept()], pad: 'x'.repeat(60 * 1024) });
  assert.ok(huge.length > 64 * 1024);
  assert.equal(decodeHeader(huge), null);
  const justUnder = encodeHeader({ v: 'x'.repeat(40 * 1024) });
  assert.ok(justUnder.length <= 64 * 1024, String(justUnder.length));
  assert.deepEqual(decodeHeader(justUnder), { v: 'x'.repeat(40 * 1024) });
});

test('readOffer returns the v2 declaration from a 402 header', () => {
  const read = readOffer(402, challenge(), 'a body nobody reads');
  assert.equal(read.x402Version, 2);
  assert.deepEqual(read.accepts, [accept()]);
  assert.deepEqual(read.resource, { url: 'https://seller.test/premium', mimeType: 'application/json' });
});

test('readOffer is case-insensitive about the header name, because HTTP is', () => {
  const encoded = encodeHeader(offer([accept()]));
  assert.deepEqual(readOffer(402, { 'payment-required': encoded }).accepts, [accept()]);
  assert.deepEqual(readOffer(402, new Map([['Payment-Required', encoded]]), undefined).accepts, [accept()]);
});

test('readOffer refuses every shape that is not a v2 header challenge', () => {
  const v1Body = { x402Version: 1, error: 'X-PAYMENT required', accepts: [{ scheme: 'exact' }] };
  /** @type {[number, Record<string, string>, string][]} */
  const cases = [
    [200, challenge(), 'not-payment-required'],
    [402, {}, 'no-payment-required-header'],
    [402, { 'PAYMENT-SIGNATURE': encodeHeader(offer([accept()])) }, 'no-payment-required-header'],
    [402, { [PAYMENT_REQUIRED]: 'garbage !!' }, 'header-not-json-object'],
    [402, { [PAYMENT_REQUIRED]: encodeHeader([1, 2]) }, 'header-not-json-object'],
    [402, { [PAYMENT_REQUIRED]: encodeHeader(offer([accept()], { x402Version: 1 })) }, 'version-not-2'],
    [402, { [PAYMENT_REQUIRED]: encodeHeader({ accepts: [accept()] }) }, 'version-not-2'],
    [402, { [PAYMENT_REQUIRED]: encodeHeader(offer([])) }, 'accepts-empty'],
    [402, { [PAYMENT_REQUIRED]: encodeHeader(offer('nope')) }, 'accepts-empty'],
    [402, { [PAYMENT_REQUIRED]: encodeHeader(offer([accept()], { accepts: undefined })) }, 'accepts-empty'],
    [402, { [PAYMENT_REQUIRED]: 'A'.repeat(70 * 1024) }, 'header-too-large'],
  ];
  for (const [status, headers, reason] of cases) {
    assert.throws(
      () => readOffer(status, headers, status === 200 ? undefined : v1Body),
      (error) => {
        assert.ok(error instanceof OfferRefused, `${reason}: ${String(error)}`);
        assert.equal(error.reason, reason, String(error.message));
        assert.equal(exitCodeFor(error), 14);
        assert.match(error.message, /^offer refused: /);
        assert.equal(JSON.stringify(error.detail).includes('X-PAYMENT'), false);
        return true;
      },
      reason,
    );
  }
});

test('a v1 body-only challenge is refused, never translated', () => {
  assert.throws(
    () => readOffer(402, {}, { x402Version: 1, accepts: [accept({ network: 'base-sepolia' })] }),
    (error) => error instanceof OfferRefused && error.reason === 'no-payment-required-header',
  );
});

test('protocolAccepts keeps a clean EVM offer as one candidate', () => {
  const result = protocolAccepts(readOffer(402, challenge()), { cluster: 'testnet', adapters: ADAPTERS });
  assert.deepEqual(result.why, []);
  assert.equal(result.candidates.length, 1);
  const [candidate] = result.candidates;
  assert.deepEqual(candidate.accept, accept());
  assert.equal(candidate.caip2, EVM_SEPOLIA);
  assert.equal(candidate.row.network, 'base');
  assert.equal(candidate.asset, USDC_SEPOLIA);
  assert.equal(candidate.payTo, SELLER.toLowerCase());
  assert.equal(candidate.units, 50_000n);
});

test('protocolAccepts keeps a clean SVM offer, with the sponsor kept verbatim', () => {
  const result = protocolAccepts(
    { x402Version: 2, accepts: [svmAccept()] },
    { cluster: 'testnet', adapters: ADAPTERS },
  );
  assert.deepEqual(result.why, []);
  assert.equal(result.candidates.length, 1);
  const [candidate] = result.candidates;
  assert.equal(candidate.row.family, 'svm');
  assert.equal(candidate.payTo, MERCHANT);
  assert.equal(candidate.asset, '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
});

test('protocolAccepts keeps the seller order and skips only what fails', () => {
  const multi = readOffer(402, {
    [PAYMENT_REQUIRED]: encodeHeader(offer([
      accept({ network: EVM_MAINNET }),
      accept({ scheme: 'upto' }),
      accept(),
      accept({ asset: '0x0000000000000000000000000000000000000000' }),
    ])),
  });
  const result = protocolAccepts(multi, { cluster: 'testnet', adapters: ADAPTERS });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].accept.scheme, 'exact');
  assert.equal(result.candidates[0].accept.network, EVM_SEPOLIA);
  assert.deepEqual(result.why, ['cluster-mismatch', 'scheme-not-exact', 'asset-not-usdc']);
});

test('protocolAccepts skips and names every unpayable offer', () => {
  const cases = [
    [accept({ network: 'eip155:1' }), 'unknown-network'],
    [accept({ network: 'base-sepolia' }), 'unknown-network'],
    [accept({ network: EVM_MAINNET }), 'cluster-mismatch'],
    [accept({ network: 84532 }), 'unknown-network'],
    [accept({ network: undefined }), 'unknown-network'],
    [accept({ scheme: 'exact ' }), 'scheme-not-exact'],
    [accept({ scheme: 'upto' }), 'scheme-not-exact'],
    [accept({ scheme: 'batch-settlement' }), 'scheme-not-exact'],
    [accept({ scheme: undefined }), 'scheme-not-exact'],
    [accept({ asset: '0x0000000000000000000000000000000000000001' }), 'asset-not-usdc'],
    [accept({ asset: undefined }), 'asset-not-usdc'],
    [accept({ amount: '0' }), 'amount-zero'],
    [accept({ amount: '00' }), 'amount-zero'],
    [accept({ amount: '1.5' }), 'amount-not-integer'],
    [accept({ amount: '-50000' }), 'amount-not-integer'],
    [accept({ amount: '1e5' }), 'amount-not-integer'],
    [accept({ amount: '0x0c3500' }), 'amount-not-integer'],
    [accept({ amount: 50_000 }), 'amount-not-integer'],
    [accept({ amount: '' }), 'amount-not-integer'],
    [accept({ amount: ' 50000' }), 'amount-not-integer'],
    [accept({ payTo: '0x0001' }), 'payto-invalid'],
    [accept({ payTo: 'shared' }), 'payto-invalid'],
    [accept({ payTo: undefined }), 'payto-invalid'],
    [accept({ maxTimeoutSeconds: 0 }), 'timeout-out-of-range'],
    [accept({ maxTimeoutSeconds: 601 }), 'timeout-out-of-range'],
    [accept({ maxTimeoutSeconds: 60.5 }), 'timeout-out-of-range'],
    [accept({ maxTimeoutSeconds: '60' }), 'timeout-out-of-range'],
    [accept({ maxTimeoutSeconds: null }), 'timeout-out-of-range'],
    [accept({ extra: { name: 'USD Coin', version: '2' } }), 'domain-mismatch'],
    [accept({ extra: { name: 'USDC', version: '3' } }), 'domain-mismatch'],
    [accept({ extra: { name: 'Tether USD', version: '2' } }), 'domain-mismatch'],
    [accept({ extra: { version: '2' } }), 'domain-mismatch'],
    [accept({ extra: { name: 'USDC' } }), 'domain-mismatch'],
    [accept({ extra: { name: 'USDC', version: 2 } }), 'domain-mismatch'],
    [accept({ extra: { name: 'USDC', version: '2', assetTransferMethod: 'permit2' } }), 'transfer-method-not-eip3009'],
    [accept({ extra: { name: 'USDC', version: '2', assetTransferMethod: 'eip3009' } }), null],
    [accept({ extra: 'not-a-record' }), 'extra-not-record'],
    [accept({ extra: [] }), 'extra-not-record'],
  ];
  for (const [entry, reason] of cases) {
    const result = protocolAccepts(
      { x402Version: 2, accepts: [entry] },
      { cluster: 'testnet', adapters: ADAPTERS },
    );
    if (reason === null) {
      assert.equal(result.candidates.length, 1, JSON.stringify(entry));
      assert.deepEqual(result.why, [], JSON.stringify(entry));
      continue;
    }
    assert.equal(result.candidates.length, 0, `${reason}: ${JSON.stringify(entry)}`);
    assert.deepEqual(result.why, [reason], JSON.stringify(entry));
  }
});

test('protocolAccepts skips SVM offers this client cannot honour', () => {
  /** @type {[unknown, string | null][]} */
  const cases = [
    [{ extra: { transactionVersions: [0] } }, 'fee-payer-missing'],
    [{ extra: { feePayer: SPONSOR } }, null],
    [{ extra: { feePayer: SPONSOR, transactionVersions: [1] } }, 'transaction-version-unsupported'],
    [{ extra: { feePayer: SPONSOR, transactionVersions: [] } }, 'transaction-version-unsupported'],
    [{ extra: { feePayer: SPONSOR, transactionVersions: 'all' } }, 'transaction-version-unsupported'],
    [{ extra: { feePayer: 'not-base58-0OIL' } }, 'fee-payer-missing'],
    [{ extra: { feePayer: SPONSOR, ataCreationRequired: true } }, 'ata-creation-required'],
    [{ extra: { feePayer: SPONSOR, splits: { a: 1 } } }, 'splits-unsupported'],
    [{ extra: { feePayer: SPONSOR, memo: 'x'.repeat(257) } }, 'memo-too-long'],
    [{ extra: { feePayer: SPONSOR, memo: 42 } }, 'memo-too-long'],
    [{ payTo: SELLER }, 'payto-invalid'],
    [{ asset: USDC_SEPOLIA }, 'asset-not-usdc'],
  ];
  for (const [over, reason] of cases) {
    const result = protocolAccepts(
      { x402Version: 2, accepts: [svmAccept(over)] },
      { cluster: 'testnet', adapters: ADAPTERS },
    );
    if (reason === null) {
      assert.equal(result.candidates.length, 1, JSON.stringify(over));
      continue;
    }
    assert.deepEqual(result.why, [reason], JSON.stringify(over));
  }
  const ok = protocolAccepts(
    { x402Version: 2, accepts: [svmAccept({ extra: { feePayer: SPONSOR, memo: 'order-42', transactionVersions: [0, 1] } })] },
    { cluster: 'testnet', adapters: ADAPTERS },
  );
  assert.equal(ok.candidates.length, 1);
});

test('protocolAccepts names a malformed offer without throwing', () => {
  const empty = [
    {},
    { accepts: [] },
    { accepts: 'nope' },
    { accepts: 42 },
    { accepts: [null] },
    { accepts: [42] },
    { accepts: ['exact'] },
  ];
  for (const envelope of empty) {
    const result = protocolAccepts(envelope, { cluster: 'testnet', adapters: ADAPTERS });
    assert.deepEqual(result.candidates, [], JSON.stringify(envelope));
    assert.ok(result.why.length >= 1, JSON.stringify(envelope));
  }
  assert.deepEqual(protocolAccepts({ accepts: [] }, { cluster: 'testnet', adapters: ADAPTERS }).why, ['accepts-empty']);
  assert.deepEqual(protocolAccepts({ accepts: [null, 42] }, { cluster: 'testnet', adapters: ADAPTERS }).why, ['accept-not-object']);
  const oneBad = protocolAccepts({ accepts: [accept(), 'nope'] }, { cluster: 'testnet', adapters: ADAPTERS });
  assert.equal(oneBad.candidates.length, 1, 'a malformed entry does not poison the others');
  assert.deepEqual(oneBad.why, ['accept-not-object']);
});

test('protocolAccepts ignores the seller extras it does not implement', () => {
  const noisy = accept({
    extensions: { 'sign-in-with-x': { nonce: 'abc' } },
    unknownField: { deeply: ['nested'] },
    extra: { name: 'USDC', version: '2', unknown: true },
  });
  const result = protocolAccepts(
    { x402Version: 2, accepts: [noisy], extensions: { a: 1 } },
    { cluster: 'testnet', adapters: ADAPTERS },
  );
  assert.equal(result.candidates.length, 1);
  assert.deepEqual(result.candidates[0].accept, noisy);
});

test('an empty candidate list is what the caller turns into a refusal', () => {
  const empty = protocolAccepts({ x402Version: 2, accepts: [accept({ scheme: 'auth-capture' })] },
    { cluster: 'testnet', adapters: ADAPTERS });
  assert.deepEqual(empty.candidates, []);
  assert.deepEqual(empty.why, ['scheme-not-exact']);
  assert.equal(typeof empty.why[0], 'string');
  assert.ok(empty.why[0].length <= 40);
});

/** @param {string} text */
function btoaUrl(text) {
  return Buffer.from(text).toString('base64url');
}
