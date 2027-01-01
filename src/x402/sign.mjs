import { UsageError } from '../shared/errors.mjs';
import { isRecord } from './checks.mjs';
import { evmPayload } from './evm/sign.mjs';
import { svmPayment } from './svm/tx.mjs';

/**
 * The payment envelope (design: x402 §3.2): the version, the resource as the
 * seller described it, the offer echoed back exactly, and the family-specific
 * signature material. This is the whole of what leaves in `PAYMENT-SIGNATURE`, and
 * the only place a payload is ever assembled — so it is the only place a caller
 * can leak one.
 *
 * @typedef {import('./offer.mjs').Candidate} Candidate
 *
 * @typedef {object} Payment
 * @property {2} x402Version
 * @property {Record<string, unknown>} [resource]
 * @property {Record<string, unknown>} accepted
 * @property {Record<string, unknown>} payload
 */

/**
 * @param {object} args
 * @param {Candidate} args.candidate the offer this payment answers
 * @param {string} args.seedHex the wallet key, used and discarded here
 * @param {number} args.now Unix seconds
 * @param {unknown} [args.resource] the seller's `resource`, if it was an object
 * @param {unknown} [args.accepted] the offer to echo, by default the one chosen
 * @param {(() => Promise<import('../net/solana/rpc.mjs').LatestBlockhash>) | undefined} [args.getBlockhash]
 * @returns {Promise<{ payment: Payment, validBefore: number }>}
 */
export async function buildPayment({ candidate, seedHex, now, resource, accepted, getBlockhash }) {
  if (!isRecord(candidate) || !isRecord(candidate.accept) || !isRecord(candidate.row)) {
    throw new UsageError('usage', 'usage: there is no offer to pay');
  }
  if (!Number.isSafeInteger(now) || /** @type {number} */ (now) <= 0) {
    throw new UsageError('usage', 'usage: the clock is not usable for a payment window');
  }
  const family = /** @type {unknown} */ (candidate.row.family);
  if (family !== 'evm' && family !== 'svm') {
    throw new UsageError('usage', 'usage: this offer is not on a network this wallet pays');
  }
  if (typeof seedHex !== 'string' || seedHex === '') {
    throw new UsageError('usage', 'usage: the wallet key is not available to sign');
  }
  const built = family === 'evm'
    ? await evmPayload({ candidate: /** @type {Candidate} */ (candidate), seedHex, now })
    : await svmPayment({
      candidate: /** @type {Candidate} */ (candidate),
      seedHex,
      now,
      getBlockhash: /** @type {(() => Promise<import('../net/solana/rpc.mjs').LatestBlockhash>)} */ (getBlockhash),
    });
  return {
    payment: /** @type {Payment} */ ({
      x402Version: 2,
      ...(isRecord(resource) ? { resource } : {}),
      accepted: isRecord(accepted) ? accepted : candidate.accept,
      payload: built.payload,
    }),
    validBefore: built.validBefore,
  };
}
