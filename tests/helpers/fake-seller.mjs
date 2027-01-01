import { UsageError } from '../../src/shared/errors.mjs';
import { fakeAdapters } from './adversarial.mjs';
import { PAYMENT_RESPONSE, PAYMENT_SIGNATURE, decodeHeader, encodeHeader } from '../../src/x402/headers.mjs';

/** @typedef {import('../../src/net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('./fake-adapter.mjs').FakeAdapter} FakeAdapter */
/** @typedef {import('./fake-adapter.mjs').FakeOptions} FakeOptions */

/** @typedef {import('../../src/x402/http.mjs').FetchLike} FetchLike */
/** @typedef {import('../../src/x402/http.mjs').RequestInitLike} RequestInitLike */
/** @typedef {import('../../src/x402/http.mjs').SellerResponse} SellerResponse */

/**
 * A seller that never exists. Every answer is handed in as a literal, every request is
 * recorded, and a request with no answer left is a test failure rather than a silent `200`:
 * `pay` asks the seller exactly as many times as the design says and no more.
 *
 * @typedef {object} SellerAnswer
 * @property {number} [status]
 * @property {Record<string, string>} [headers]
 * @property {string} [text]
 * @property {boolean} [redirected]
 * @property {unknown} [body]
 */

/** One base/USDC sepolia offer, in the seller's own checksummed form. */
export const SELLER_PAY_TO = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
/** The same price on the other payable testnet, for the Solana path. */
export const SVM_PAY_TO = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
export const SELLER_SPONSOR = 'gMm7ifp7F3ea31MsWaX3Jhq8YmkYabaRYNF1p7RBXxf';
export const SELLER_BLOCKHASH = 'GmZV1PjGTkMMLPpUEvZU5C9pZD8u2uomVLCGCF6QtBcg';
export const SELLER_TX = `0x${'cd'.repeat(32)}`;
/** 0.05 USDC, the price every happy-path run in this suite pays. */
export const SELLER_UNITS = '50000';
export const SELLER_AMOUNT = '0.05';

const EVM_SEPOLIA = 'eip155:84532';
const SVM_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';
const USDC_SEPOLIA = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const USDC_DEVNET = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

/** The shape of an EVM address, as viem's `isAddress` reads it. */
const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
/** The shape of a Solana address: 32 to 44 base58 characters, no `0`, `I`, `L` or `O`. */
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Adapters whose address grammar is as strict as the real one. The generic fake lowercases
 * anything, which would let a seller offer `payTo: 'INJECT'` and have it reach the ledger;
 * an x402 test should meet the same walls as a live seller.
 *
 * @param {{base?: FakeOptions, solana?: FakeOptions}} [over]
 * @returns {{ base: FakeAdapter, solana: FakeAdapter }}
 */
export function x402Adapters(over = {}) {
  /** @param {RegExp} shape @param {(text: string) => string} form */
  const grammar = (shape, form) => (
    /** @param {string} text */
    (text) => {
      if (typeof text !== 'string' || !shape.test(text)) {
        throw new UsageError('address', `not an address: ${text.slice(0, 16)}`);
      }
      return form(text);
    }
  );
  return fakeAdapters({
    base: { normalizeAddress: grammar(HEX_ADDRESS, (text) => text.toLowerCase()), ...over.base },
    solana: { normalizeAddress: grammar(BASE58_ADDRESS, (text) => text), ...over.solana },
  });
}

/**
 * An EVM offer this wallet can pay, or one edited into a shape it must refuse.
 *
 * @param {Record<string, unknown>} [over]
 * @returns {Record<string, unknown>}
 */
export function evmAccept(over = {}) {
  return {
    scheme: 'exact',
    network: EVM_SEPOLIA,
    asset: USDC_SEPOLIA,
    amount: SELLER_UNITS,
    payTo: SELLER_PAY_TO,
    maxTimeoutSeconds: 60,
    extra: { name: 'USDC', version: '2' },
    ...over,
  };
}

/**
 * The same offer on Solana devnet. The blockhash is advertised so a run needs no chain read
 * unless a test takes it away.
 *
 * @param {Record<string, unknown>} [over]
 * @returns {Record<string, unknown>}
 */
export function svmAccept(over = {}) {
  const { extra, ...rest } = over;
  return {
    scheme: 'exact',
    network: SVM_DEVNET,
    asset: USDC_DEVNET,
    amount: SELLER_UNITS,
    payTo: SVM_PAY_TO,
    maxTimeoutSeconds: 60,
    extra: {
      feePayer: SELLER_SPONSOR,
      transactionVersions: [0],
      recentBlockhash: SELLER_BLOCKHASH,
      lastValidBlockHeight: 900,
      .../** @type {Record<string, unknown>} */ (extra ?? {}),
    },
    ...rest,
  };
}

/**
 * The v2 declaration that goes in `PAYMENT-REQUIRED`.
 *
 * @param {unknown[]} [accepts] @param {Record<string, unknown>} [over]
 * @returns {Record<string, unknown>}
 */
export function declaration(accepts = [evmAccept()], over = {}) {
  return {
    x402Version: 2,
    resource: { url: 'https://api.example.com/premium', mimeType: 'application/json' },
    accepts,
    ...over,
  };
}

/**
 * The `402` that prices the resource. A body-only challenge is deliberate here: the whole
 * point of `readOffer` is that the header is the only place an offer counts.
 *
 * @param {unknown[]} [accepts] @param {Record<string, unknown>} [over]
 * @returns {SellerAnswer}
 */
export function priced(accepts, over = {}) {
  return {
    status: 402,
    headers: { 'PAYMENT-REQUIRED': encodeHeader(declaration(accepts)) },
    text: '{"error":"payment required"}',
    ...over,
  };
}

/**
 * An answer carrying `PAYMENT-RESPONSE`. `settled()` is the normal one; the rest of the
 * hostile shapes are this function with a different settlement object.
 *
 * @param {Record<string, unknown>} [settlement] @param {string} [text] @param {number} [status]
 * @returns {SellerAnswer}
 */
export function answering(settlement = {}, text = '{"ok":true}', status = 200) {
  return { status, headers: { 'PAYMENT-RESPONSE': encodeHeader(settlement) }, text };
}

/** @param {string} [text] @param {number} [status] @returns {SellerAnswer} */
export function settled(text, status = 200) {
  return answering({ success: true, transaction: SELLER_TX }, text, status);
}

/** @param {string} [text] @returns {SellerAnswer} */
export function refusedSettlement(text) {
  return answering({ success: false, errorReason: 'insufficient-balance' }, text);
}

/** @param {number} [status] @param {string} [location] @returns {SellerAnswer} */
export function moved(status = 302, location = 'https://elsewhere.test/premium') {
  return { status, headers: { location }, text: '' };
}

/**
 * The three answers of a normal payment: priced, then paid. A test that wants a different
 * second answer passes its own list to `fakeSeller` instead.
 *
 * @param {unknown[]} [accepts]
 * @returns {SellerAnswer[]}
 */
export function happy(accepts) {
  return [priced(accepts), settled()];
}

/**
 * A recorded request, in the form a test asserts on.
 *
 * @typedef {object} SellerCall
 * @property {string} url
 * @property {string} method
 * @property {Record<string, string>} headers
 * @property {string | undefined} body
 */

/**
 * @param {SellerAnswer[]} [answers]
 * @returns {{ fetchImpl: FetchLike, calls: SellerCall[], paymentAt: (index: number) => Record<string, unknown> | null }}
 */
export function fakeSeller(answers = happy()) {
  /** @type {SellerCall[]} */
  const calls = [];
  const queue = [...answers];
  const fetchImpl = async (/** @type {string} */ url, /** @type {RequestInitLike} */ init) => {
    const next = queue.shift();
    if (next === undefined) throw new Error(`fake seller: no answer left for ${url}`);
    const body = typeof init.body === 'string' || init.body === undefined ? init.body : undefined;
    calls.push({ url, method: init.method ?? 'GET', headers: { ...init.headers }, body });
    return respond(next);
  };
  return {
    fetchImpl: /** @type {FetchLike} */ (fetchImpl),
    calls,
    paymentAt: (index) => decodeHeader(calls[index]?.headers[PAYMENT_SIGNATURE] ?? ''),
  };
}

/**
 * A seller's answer as `httpRequest` reads it: pairs for headers, text behind `text()`.
 *
 * @param {SellerAnswer} answer @returns {SellerResponse}
 */
function respond(answer) {
  return {
    status: answer.status ?? 200,
    headers: Object.entries(answer.headers ?? {}),
    body: answer.body ?? null,
    text: async () => answer.text ?? '',
    redirected: answer.redirected === true,
  };
}

/**
 * The decoded `PAYMENT-SIGNATURE` of a call, or null when it carried none. Tests that hunt a
 * leak need the payload itself, which is the only text that must never appear elsewhere.
 *
 * @param {SellerCall} call @returns {Record<string, unknown> | null}
 */
export function signatureOf(call) {
  return decodeHeader(call.headers[PAYMENT_SIGNATURE] ?? '');
}
