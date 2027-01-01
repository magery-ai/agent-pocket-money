import { withLock } from '../ledger/lock.mjs';
import { countOpen, createPending, findPendingByIntentHash } from '../ledger/pending.mjs';
import { pendingFileHash } from '../ledger/pending-shape.mjs';
import { resolve } from '../ledger/resolve.mjs';
import { newUlid } from '../shared/id.mjs';
import { REQUEST_CAP, tooManyRequests } from './send-match.mjs';

/** @typedef {import('../ledger/pending.mjs').PendingRequest} PendingRequest */
/** @typedef {import('../ledger/pending-shape.mjs').PendingIntent} PendingIntent */
/** @typedef {import('../ledger/pending-shape.mjs').X402Request} X402Request */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('./pay-quote.mjs').PayQuote} PayQuote */
/** @typedef {import('./pay-quote.mjs').PayTarget} PayTarget */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */

/**
 * @typedef {object} PayRequestResult
 * @property {PendingRequest} pending
 * @property {'new' | 'reused' | 'already-approved'} status
 */

/**
 * Ask for the same terms again and get one request: an open identical one is reused, an
 * approved one is reported so the caller can spend it, and only a third case writes a file.
 * Ten open requests is the bound, shared with `send` (design §11.2). Nothing is signed here
 * and the paid response is never fetched.
 *
 * @param {{ home: string, quote: PayQuote, cluster: Cluster, adapters: Adapters,
 *   now: Date }} args
 * @returns {Promise<PayRequestResult>}
 */
export async function requestPay({ home, quote, cluster, adapters, now }) {
  const intent = intentOf(quote, cluster);
  const request = requestOf(quote.target);
  const hash = pendingFileHash(intent, request);
  await resolve(home, adapters, now, cluster);
  return withLock(home, async () => {
    const existing = findPendingByIntentHash(home, hash, cluster, now, 'x402');
    if (existing !== null) return { pending: existing, status: approvedStatus(existing) };
    if (countOpen(home, now) >= REQUEST_CAP) throw tooManyRequests(home, now);
    return {
      status: /** @type {const} */ ('new'),
      pending: createPending(home, {
        id: newUlid(now),
        now,
        intent,
        feeEstimate: '0',
        feeAsset: quote.native.symbol,
        policyMode: quote.policy.mode,
        request,
      }),
    };
  });
}

/**
 * The terms an approval is given for: four money fields plus the resource the hash derives
 * from the request, so the same seller at the same price is the same intent on GET or POST
 * and a different method is a different one (design: x402 §9).
 *
 * @param {PayQuote} quote @param {Cluster} cluster @returns {PendingIntent}
 */
export function intentOf(quote, cluster) {
  return {
    cluster,
    network: quote.candidate.row.network,
    asset: quote.usdc.symbol,
    to: quote.candidate.payTo,
    amount: quote.amount,
  };
}

/**
 * The endpoint half of the request file, from the target the quote was built on. The body is
 * deliberately absent: a body is not a money term, so it is neither consented to nor hashed.
 *
 * @param {PayTarget} target @returns {X402Request}
 */
export function requestOf(target) {
  return { kind: 'x402', host: target.host, url: target.url, method: target.method };
}

/**
 * @param {PendingRequest} pending @returns {'reused' | 'already-approved'}
 */
function approvedStatus(pending) {
  return pending.approvedAt === undefined ? 'reused' : 'already-approved';
}
