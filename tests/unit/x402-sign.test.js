import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  address as kitAddress,
  getBase58Codec,
  getCompiledTransactionMessageDecoder,
  getInstructionsFromCompiledTransactionMessage,
} from '@solana/kit';
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { getAddress, recoverTypedDataAddress } from 'viem';
import { ChainError, UsageError } from '../../src/shared/errors.mjs';
import { buildPayment } from '../../src/x402/sign.mjs';
import { computeBudget } from '../../src/x402/svm/compute.mjs';
import { x402Asset } from '../../src/x402/assets.mjs';
import { addressOf as evmAddressOf } from '../../src/net/base/keys.mjs';
import { addressOf as svmAddressOf } from '../../src/net/solana/keys.mjs';

/** @typedef {import('../../src/x402/offer.mjs').Candidate} Candidate */
/** @typedef {import('../../src/x402/sign.mjs').Payment} Payment */
/** @typedef {import('../../src/x402/http.mjs').RequestInitLike} RequestInitLike */

/**
 * @typedef {object} Eip3009Authorization
 * @property {string} from
 * @property {string} to
 * @property {string} value
 * @property {string} validAfter
 * @property {string} validBefore
 * @property {string} nonce
 */

const SEED = '01'.repeat(32);
const EVM_SEPOLIA = 'eip155:84532';
const SVM_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const USDC_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';
const SELLER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const SPONSOR = 'gMm7ifp7F3ea31MsWaX3Jhq8YmkYabaRYNF1p7RBXxf';
const FALLBACK = '29nq7pvtFL8EYfkuvbrx5S7AqfFAG2QKLQ2qRURcQsDc';
const MERCHANT = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const NOW = 1_797_100_000;
const BLOCKHASH = 'GmZV1PjGTkMMLPpUEvZU5C9pZD8u2uomVLCGCF6QtBcg';
const RESOURCE = { url: 'https://seller.test/premium', mimeType: 'application/json' };
const OURS_SVM = svmAddressOf(SEED);
const OURS_EVM = evmAddressOf(SEED);
const EVM_DOMAIN = /** @type {{ name: string, version: string }} */ (x402Asset(EVM_SEPOLIA)?.domain);
const base58 = getBase58Codec();
/**
 * The ComputeBudget program, pinned as the bytes it decodes to instead of as a second
 * hand-written address. A base58 string one character longer is a different 32-byte key
 * with no account behind it and nothing throws, so every check here compares bytes: the
 * source and this file can then only agree by both being right.
 */
const COMPUTE_BUDGET_BYTES = '0306466fe5211732ffecadba72c39be7bc8ce5bbc5f7126b2c439b3a40000000';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
/** The address those bytes encode, for the assertions that name an instruction's program. */
const COMPUTE_BUDGET = base58.decode(Buffer.from(COMPUTE_BUDGET_BYTES, 'hex'));

const SOURCE_ATA = await ata(OURS_SVM, MINT);
const SELLER_ATA = await ata(MERCHANT, MINT);

/** @param {string} owner @param {string} mint */
async function ata(owner, mint) {
  const [found] = await findAssociatedTokenPda({
    owner: kitAddress(owner),
    mint: kitAddress(mint),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  return String(found);
}

/** @param {Record<string, unknown>} [over] */
function evmAccept(over = {}) {
  return {
    scheme: 'exact',
    network: EVM_SEPOLIA,
    asset: USDC_SEPOLIA,
    amount: '50000',
    payTo: SELLER,
    maxTimeoutSeconds: 60,
    extra: { name: 'USDC', version: '2' },
    ...over,
  };
}

/** @param {Record<string, unknown>} [over] @returns {Candidate} */
function evmCandidate(over = {}) {
  return {
    accept: evmAccept(over),
    caip2: EVM_SEPOLIA,
    row: { family: 'evm', cluster: 'testnet', network: 'base', label: 'sepolia' },
    asset: USDC_SEPOLIA,
    payTo: SELLER.toLowerCase(),
    units: 50_000n,
  };
}

/** @param {Record<string, unknown>} [over] @param {Record<string, unknown>} [extraOver] @returns {Candidate} */
function svmCandidate(over = {}, extraOver = {}) {
  return {
    accept: {
      scheme: 'exact',
      network: SVM_DEVNET,
      asset: MINT,
      amount: '250000',
      payTo: MERCHANT,
      maxTimeoutSeconds: 30,
      extra: {
        feePayer: SPONSOR,
        transactionVersions: [0],
        recentBlockhash: BLOCKHASH,
        lastValidBlockHeight: 900,
        ...extraOver,
      },
      ...over,
    },
    caip2: SVM_DEVNET,
    row: { family: 'svm', cluster: 'testnet', network: 'solana', label: 'devnet' },
    asset: MINT,
    payTo: MERCHANT,
    units: 250_000n,
  };
}

/**
 * The one call site of `buildPayment` in this suite, with the seams a live `pay`
 * would fill from the wallet and the network.
 *
 * @param {Candidate} candidate
 * @param {Record<string, unknown>} [over]
 */
function sign(candidate, over = {}) {
  const args = {
    candidate,
    seedHex: SEED,
    now: NOW,
    resource: RESOURCE,
    accepted: candidate.accept,
    getBlockhash: async () => ({
      blockhash: /** @type {import('@solana/kit').Blockhash} */ (BLOCKHASH),
      lastValidBlockHeight: 900n,
    }),
    ...over,
  };
  return buildPayment(/** @type {Parameters<typeof buildPayment>[0]} */ (args));
}

/** @param {Payment} payment @returns {Eip3009Authorization} */
function authorizationOf(payment) {
  return /** @type {Eip3009Authorization} */ (payment.payload.authorization);
}

/** @param {Payment} payment @returns {string} */
function transactionOf(payment) {
  return /** @type {string} */ (payment.payload.transaction);
}

/**
 * The wire transaction, taken apart by hand: the signature prefix is a compact
 * length, then one 64-byte slot per signer, then the compiled message.
 *
 * @param {string} wire
 */
function decode(wire) {
  const bytes = Buffer.from(wire, 'base64');
  let offset = 0;
  let count = 0;
  let shift = 0;
  for (;;) {
    const byte = bytes[offset];
    offset += 1;
    count |= (byte & 0x7f) << shift;
    shift += 7;
    if ((byte & 0x80) === 0) break;
  }
  /** @type {Buffer[]} */
  const signatures = [];
  for (let i = 0; i < count; i += 1) {
    signatures.push(bytes.subarray(offset, offset + 64));
    offset += 64;
  }
  const compiled = getCompiledTransactionMessageDecoder().decode(bytes.subarray(offset));
  return {
    count,
    signatures,
    compiled,
    accounts: compiled.staticAccounts.map((one) => String(one)),
    instructions: getInstructionsFromCompiledTransactionMessage(compiled),
  };
}

/** @param {unknown} bytes */
function dataOf(bytes) {
  return Buffer.from(/** @type {Uint8Array} */ (bytes ?? new Uint8Array()));
}

/** @param {number} value */
function u32le(value) {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value);
  return buf.toString('hex');
}

/** @param {bigint} value */
function u64le(value) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value);
  return buf.toString('hex');
}

test('an EVM payment carries an EIP-3009 authorization signed by this wallet', async () => {
  const { payment, validBefore } = await sign(evmCandidate());
  assert.equal(payment.x402Version, 2);
  assert.deepEqual(payment.resource, RESOURCE);
  assert.deepEqual(payment.accepted, evmAccept());
  assert.deepEqual(Object.keys(payment.payload).sort(), ['authorization', 'signature']);

  const authorization = authorizationOf(payment);
  assert.deepEqual(
    { ...authorization, from: authorization.from.toLowerCase(), nonce: 'set' },
    {
      from: OURS_EVM,
      to: getAddress(SELLER),
      value: '50000',
      validAfter: '0',
      validBefore: String(NOW + 60),
      nonce: 'set',
    },
  );
  assert.match(authorization.nonce, /^0x[0-9a-f]{64}$/);
  assert.match(String(payment.payload.signature), /^0x[0-9a-f]{130}$/);
  assert.equal(validBefore, NOW + 60);
});

test('the EVM signature recovers to the paying account under the table domain', async () => {
  const { payment } = await sign(evmCandidate());
  const authorization = authorizationOf(payment);
  const recovered = await recoverTypedDataAddress({
    domain: { ...EVM_DOMAIN, chainId: 84532, verifyingContract: /** @type {`0x${string}`} */ (USDC_SEPOLIA) },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: /** @type {`0x${string}`} */ (authorization.from),
      to: /** @type {`0x${string}`} */ (authorization.to),
      value: BigInt(authorization.value),
      validAfter: 0n,
      validBefore: BigInt(authorization.validBefore),
      nonce: /** @type {`0x${string}`} */ (authorization.nonce),
    },
    signature: /** @type {`0x${string}`} */ (payment.payload.signature),
  });
  assert.equal(recovered.toLowerCase(), OURS_EVM);
});

/** The timeouts both family rules walk: the floor, the middle, the cap, one over, the ceiling. */
const TIMEOUTS = [1, 30, 90, 91, 600];

test('an EVM authorization lasts exactly the timeout the seller asked for', async () => {
  for (const timeout of TIMEOUTS) {
    const { validBefore, payment } = await sign(evmCandidate({ maxTimeoutSeconds: timeout }));
    assert.equal(validBefore, NOW + timeout, String(timeout));
    assert.equal(authorizationOf(payment).validBefore, String(NOW + timeout));
  }
});

test('an SVM payment stops at ninety seconds even when the seller asked for longer', async () => {
  for (const timeout of TIMEOUTS) {
    const { validBefore } = await sign(svmCandidate({ maxTimeoutSeconds: timeout }));
    assert.equal(validBefore, NOW + Math.min(timeout, 90), String(timeout));
  }
});

test('a timeout that is not a positive integer authorizes one second', async () => {
  for (const timeout of [undefined, null, 0, -60, 1.5, '60', 2 ** 53]) {
    const evm = await sign(evmCandidate({ maxTimeoutSeconds: timeout }));
    assert.equal(evm.validBefore, NOW + 1, JSON.stringify(timeout));
    assert.equal(authorizationOf(evm.payment).validBefore, String(NOW + 1));
    const svm = await sign(svmCandidate({ maxTimeoutSeconds: timeout }));
    assert.equal(svm.validBefore, NOW + 1, JSON.stringify(timeout));
  }
});

test('the known seed signs from the address the wallet derives', async () => {
  assert.equal(OURS_SVM, 'AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9');
});

test('each payment draws a fresh nonce', async () => {
  const first = await sign(evmCandidate());
  const second = await sign(evmCandidate());
  assert.notEqual(authorizationOf(first.payment).nonce, authorizationOf(second.payment).nonce);
});

test('the envelope echoes the accepted offer byte for byte', async () => {
  const accept = evmAccept({ extra: { name: 'USDC', version: '2', unknown: { z: 1, a: [2] } } });
  const { payment } = await sign(evmCandidate(), { accepted: accept });
  assert.equal(JSON.stringify(payment.accepted), JSON.stringify(accept));
  assert.notEqual(payment.accepted, undefined);
});

test('a resource that is not an object is dropped, never reshaped', async () => {
  for (const value of ['https://seller.test/premium', null, 42, undefined, [1]]) {
    const { payment } = await sign(evmCandidate(), { resource: value });
    assert.equal('resource' in payment, false, JSON.stringify(value));
  }
});

test('a bad key is a usage error that never repeats the key', async () => {
  for (const seed of ['zz', '0x4c08', undefined, '0'.repeat(63)]) {
    await assert.rejects(
      () => sign(evmCandidate(), { seedHex: seed }),
      (error) => {
        assert.ok(error instanceof UsageError, String(error));
        assert.equal(String(error.message).includes(SEED), false);
        assert.equal(JSON.stringify(error.detail ?? {}).includes(SEED), false);
        return true;
      },
      String(seed),
    );
  }
});

test('an SVM payment is a version-0 transaction the sponsor still has to sign', async () => {
  const { payment, validBefore } = await sign(svmCandidate());
  const wire = transactionOf(payment);
  assert.deepEqual(Object.keys(payment.payload), ['transaction']);
  assert.match(wire, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.equal(validBefore, NOW + 30);

  const decoded = decode(wire);
  assert.equal(decoded.count, 2);
  assert.equal(decoded.signatures[0].every((b) => b === 0), true, 'the sponsor slot stays zero');
  assert.equal(decoded.signatures[1].every((b) => b === 0), false, 'we signed the token-owner slot');
  assert.equal(decoded.compiled.version, 0);
  assert.equal(decoded.accounts[0], SPONSOR);
  assert.equal(decoded.accounts.includes(OURS_SVM), true, 'we are the token owner');
  assert.deepEqual(
    decoded.instructions.map((ix) => String(ix.programAddress)),
    [COMPUTE_BUDGET, COMPUTE_BUDGET, TOKEN_PROGRAM, MEMO_PROGRAM],
  );
});

test('the compute budget is 20000 units at 1 micro-lamport, written by hand', async () => {
  const { payment } = await sign(svmCandidate());
  const [limit, price] = decode(transactionOf(payment)).instructions;
  // SetComputeUnitLimit(20_000) and SetComputeUnitPrice(1) are the program's
  // instructions 2 and 3, each one discriminator byte and one little-endian integer.
  assert.equal(dataOf(limit?.data).toString('hex'), `02${u32le(20_000)}`);
  assert.equal(dataOf(price?.data).toString('hex'), '030100000000000000');
  assert.equal(limit?.accounts?.length ?? 0, 0, 'the budget instructions take no accounts');
  assert.equal(price?.accounts?.length ?? 0, 0);
});

/**
 * The program an instruction names, as a plain string. A decoded instruction and a
 * built one are different shapes, so both go through this one door: every program-id
 * check below compares bytes, which is what keeps a wrong literal in the source from
 * being confirmed by the same wrong literal here.
 *
 * @param {unknown} instruction
 * @returns {string}
 */
function programAddressOf(instruction) {
  const found = /** @type {{ programAddress?: unknown }} */ (instruction ?? {}).programAddress;
  return String(found ?? '');
}

test('the budget instructions name the program that exists, by bytes', async () => {
  const { payment } = await sign(svmCandidate());
  const [limit, price] = decode(transactionOf(payment)).instructions;
  const named = [['limit', programAddressOf(limit)], ['price', programAddressOf(price)]];
  for (const instruction of computeBudget()) named.push(['source', programAddressOf(instruction)]);
  assert.equal(named.length, 4, 'two budget instructions, the same two the source builds');
  for (const [name, value] of named) {
    const bytes = base58.encode(value);
    assert.equal(Buffer.from(bytes).toString('hex'), COMPUTE_BUDGET_BYTES,
      `${name} calls the compute-budget program, not a key one character away from it`);
  }
});

test('every program id the SVM path writes decodes to 32 bytes and round-trips', () => {
  const ids = {
    'compute budget': programAddressOf(computeBudget()[0]),
    token: TOKEN_PROGRAM,
    memo: MEMO_PROGRAM,
  };
  for (const [name, value] of Object.entries(ids)) {
    const bytes = base58.encode(value);
    assert.equal(bytes.length, 32, `${name} decodes to a program id's 32 bytes`);
    assert.equal(base58.decode(bytes), value, `${name} encodes back to itself`);
  }
  assert.equal(ids.token, TOKEN_PROGRAM_ADDRESS, 'the token id is the one the token SDK ships');
});

test('the transfer moves the offer amount of the table mint to the seller ATA', async () => {
  const { payment } = await sign(svmCandidate());
  const decoded = decode(transactionOf(payment));
  assert.equal(dataOf(decoded.instructions[2]?.data).toString('hex'), `0c${u64le(250_000n)}06`);
  for (const account of [SOURCE_ATA, SELLER_ATA, MINT, OURS_SVM]) {
    assert.equal(decoded.accounts.includes(account), true, account);
  }
});

test('the memo is the seller text, or 32 hex characters of our own', async () => {
  const { payment } = await sign(svmCandidate({}, { memo: 'invoice 42' }));
  const ix = decode(transactionOf(payment)).instructions[3];
  assert.equal(dataOf(ix?.data).toString('utf8'), 'invoice 42');

  const mine = dataOf(decode(transactionOf((await sign(svmCandidate())).payment)).instructions[3]?.data)
    .toString('utf8');
  assert.match(mine, /^[0-9a-f]{32}$/);
  const again = dataOf(decode(transactionOf((await sign(svmCandidate())).payment)).instructions[3]?.data)
    .toString('utf8');
  assert.notEqual(mine, again, 'a unique memo keeps two payments from sharing a hash');

  // An empty memo makes no two payments differ, so it is the same as none: without this fallback a
  // second identical payment is a `duplicate_settlement` rather than a payment. Both halves matter —
  // the bytes APM writes, and the whole transaction two builds of one offer compiles down to.
  const first = await sign(svmCandidate({}, { memo: '' }));
  const second = await sign(svmCandidate({}, { memo: '' }));
  const empty = dataOf(decode(transactionOf(first.payment)).instructions[3]?.data).toString('utf8');
  assert.match(empty, /^[0-9a-f]{32}$/, 'a seller cannot make two payments share a message');
  assert.notEqual(transactionOf(first.payment), transactionOf(second.payment),
    'one empty memo still builds two transactions');

  // A memo the seller did mean to send is kept byte for byte, including one that is only spaces.
  const spaces = dataOf(decode(transactionOf((await sign(svmCandidate({}, { memo: '  ' }))).payment))
    .instructions[3]?.data).toString('utf8');
  assert.equal(spaces, '  ');
});

test('the lifetime prefers the offer and reads the chain only when it must', async () => {
  const advertised = decode(transactionOf((await sign(svmCandidate())).payment));
  assert.equal(String(advertised.compiled.lifetimeToken), BLOCKHASH);

  let reads = 0;
  const getBlockhash = async () => {
    reads += 1;
    return {
      blockhash: /** @type {import('@solana/kit').Blockhash} */ (FALLBACK),
      lastValidBlockHeight: 1234n,
    };
  };
  const fresh = await sign(svmCandidate({}, { recentBlockhash: undefined, lastValidBlockHeight: undefined }),
    { getBlockhash });
  assert.equal(reads, 1);
  assert.equal(String(decode(transactionOf(fresh.payment)).compiled.lifetimeToken), FALLBACK);

  for (const bad of ['not base58 0OIl', 'too-short', '', 42, 'x'.repeat(45), null]) {
    const ignored = await sign(svmCandidate({}, { recentBlockhash: bad, lastValidBlockHeight: undefined }),
      { getBlockhash });
    assert.equal(String(decode(transactionOf(ignored.payment)).compiled.lifetimeToken),
      FALLBACK, JSON.stringify(bad));
  }
  assert.equal(reads, 7, 'every unusable advertisement costs one read');
});

test('a height the seller did not mean still keeps the blockhash it did mean', async () => {
  const heights = [undefined, -1, 1.5, '9o0', '', null, Number.NaN, Number.MAX_SAFE_INTEGER + 1];
  let reads = 0;
  const getBlockhash = async () => {
    reads += 1;
    return {
      blockhash: /** @type {import('@solana/kit').Blockhash} */ (FALLBACK),
      lastValidBlockHeight: 4321n,
    };
  };
  for (const height of heights) {
    const { payment } = await sign(svmCandidate({}, { lastValidBlockHeight: height }), { getBlockhash });
    assert.equal(String(decode(transactionOf(payment)).compiled.lifetimeToken),
      BLOCKHASH, JSON.stringify(height));
  }
  assert.equal(reads, 0, 'the payment outlives its height: only the blockhash is on the wire');
});

test('a paid SVM message fits the 1232-byte transaction limit', async () => {
  const { payment } = await sign(svmCandidate({}, { memo: 'm'.repeat(256) }));
  assert.ok(Buffer.from(transactionOf(payment), 'base64').length <= 1232);
});

test('an SVM payment without any blockhash does not sign', async () => {
  const candidate = svmCandidate({}, { recentBlockhash: undefined, lastValidBlockHeight: undefined });
  const failing = async () => {
    throw new Error('offline');
  };
  await assert.rejects(
    () => sign(candidate, { getBlockhash: failing }),
    (error) => {
      assert.ok(error instanceof ChainError, String(error));
      assert.equal(error.reason, 'blockhash-unavailable');
      assert.match(error.message, /blockhash/);
      assert.equal(String(error.message).includes('offline'), false);
      return true;
    },
  );
});

test('buildPayment needs a candidate, a seed and a clock', async () => {
  for (const over of [{ candidate: undefined }, { seedHex: undefined }, { now: undefined }, { now: 0 }]) {
    await assert.rejects(
      // @ts-expect-error deliberately missing arguments
      () => buildPayment({ resource: RESOURCE, ...over }),
      (error) => {
        assert.ok(error instanceof UsageError, String(error));
        return true;
      },
      JSON.stringify(over),
    );
  }
});
