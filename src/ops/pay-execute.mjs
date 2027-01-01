import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { openPending, pendingKind } from '../ledger/pending.mjs';
import { pendingFileHash } from '../ledger/pending-shape.mjs';
import { resolveLocked } from '../ledger/resolve.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { UsageError } from '../shared/errors.mjs';
import { intentOf, requestOf } from './pay-request.mjs';
import { guardQuote } from './pay-guard.mjs';
import { quotePay } from './pay-quote.mjs';
import { spentPay } from './pay-ledger.mjs';
import { signAndPay } from './pay-sign.mjs';
import {
  clusterMismatch,
  hashMismatch,
  modeChanged,
  notApproved,
  tooManyOpenRows,
  wrongCommand,
} from './send-errors.mjs';
import { lockedWithCluster } from './send-result.mjs';

/** @typedef {import('../ledger/pending.mjs').PendingRequest} PendingRequest */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../net/solana/rpc.mjs').LatestBlockhash} LatestBlockhash */
/** @typedef {import('../x402/http.mjs').FetchLike} FetchLike */
/** @typedef {import('./pay-quote.mjs').PayQuote} PayQuote */
/** @typedef {import('./pay-quote.mjs').PayTarget} PayTarget */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */

/** At most three open rows per network, of either kind (design: x402 §7 invariant 11). */
const OPEN_ROW_LIMIT = 3;

/**
 * @typedef {object} PayRun
 * @property {string} home
 * @property {Cluster} cluster
 * @property {Adapters} adapters
 * @property {FetchLike} fetchImpl
 * @property {Date} [now]
 * @property {string} [id] an approved request to execute
 * @property {PayTarget} [target] the endpoint this call asks for
 * @property {PayQuote} [quote] an offer probed and guarded a moment ago
 * @property {(() => Promise<LatestBlockhash>) | undefined} [getBlockhash]
 */

/**
 * The one path that spends money (design: x402 §7). Under the single state lock: resolve, then
 * refuse to sign twice for a spent approval, then probe unless the caller only just did, then
 * re-verify the request, run the money guards again, bound the open rows, and hand the terms to
 * the signer. The row is the consumed approval, so the append comes before the signature and the
 * pending file goes with it.
 *
 * The policy is read inside the lock and never taken from the caller, and `guardQuote` runs a
 * second time here even though the caller's quote has already passed it. Both are the same thing:
 * an approval can sit for an hour, and a limit that held when the offer was probed is not a
 * promise about the moment the money is signed. The quote is not re-probed — the seller was asked
 * once, and what a human approved is that price at that endpoint — so this costs two balance reads
 * and a ledger fold, and no request. What stays the caller's is the mode decision: `auto` and
 * `allowlist` were settled outside the lock, exactly as `autoSend` labels its result with the mode
 * that authorized it, so a policy flipped to `confirm` between the probe and this lock is caught by
 * the request check below (`modeChanged`, exit `12`) and not by a new refusal invented here.
 *
 * @param {PayRun} args
 * @returns {Promise<import('../cli/render/pay.mjs').PayView>}
 */
export async function executePay(args) {
  const { home, cluster, adapters, fetchImpl, now = new Date() } = args;
  return lockedWithCluster(home, cluster, async () => {
    const policy = loadPolicy(home);
    await resolveLocked(home, adapters, now, cluster);
    const spent = args.id === undefined ? null : spentPay(home, args.id, policy.mode, now);
    if (spent !== null) return spent;
    const pending = openRequest(home, args, now, cluster);
    if (pending !== undefined && policy.mode !== pending.policyMode) throw modeChanged(pending.id);
    const quote = args.quote ?? await quotePay({
      home, policy, target: targetFor(pending, args), cluster, adapters, now, fetchImpl,
    });
    if (pending !== undefined) assertSameTerms(pending, quote, cluster);
    await guardQuote({ home, policy, quote, cluster, adapters, now });
    boundOpenRows(home, now, cluster, quote.candidate.row.network);
    return signAndPay({
      home, cluster, now, fetchImpl, quote, approvalId: pending?.id, getBlockhash: args.getBlockhash,
    });
  });
}

/**
 * The request this run may spend: none for a plain `pay`, an approved x402 one for
 * `pay --request`. The kind comes first, because running the wrong command spends a consent that
 * was given to the other one.
 *
 * @param {string} home @param {PayRun} args @param {Date} now @param {Cluster} cluster
 * @returns {PendingRequest | undefined}
 */
function openRequest(home, args, now, cluster) {
  if (args.id === undefined) return undefined;
  const pending = openPending(home, args.id, now);
  if (pendingKind(pending) !== 'x402') throw wrongCommand(args.id, 'send');
  if (pending.cluster !== cluster) throw clusterMismatch(pending.cluster, cluster, args.id);
  if (pending.approvedAt === undefined) throw notApproved(args.id);
  return pending;
}

/**
 * The endpoint to run against. This call's target wins over the file's: the approval is for
 * money terms at an address, which `assertSameTerms` proves still hold, and the body was never
 * part of it (design: x402 §9). A `--request` run has no target of its own, so the file speaks.
 *
 * @param {PendingRequest | undefined} pending @param {PayRun} args @returns {PayTarget}
 */
function targetFor(pending, args) {
  if (args.target !== undefined) return args.target;
  if (pending !== undefined) {
    return {
      url: /** @type {string} */ (pending.url),
      host: /** @type {string} */ (pending.host),
      method: /** @type {'GET' | 'POST'} */ (pending.method),
    };
  }
  throw new UsageError('usage', 'usage: pay needs a url or a request');
}

/**
 * The file's own hash, recomputed from what the seller just offered: the same price to the same
 * payee at the same endpoint, or this approval is not for this payment.
 *
 * @param {PendingRequest} pending @param {PayQuote} quote @param {Cluster} cluster @returns {void}
 */
function assertSameTerms(pending, quote, cluster) {
  const hash = pendingFileHash(intentOf(quote, cluster), requestOf(quote.target));
  if (hash !== pending.intentHash) throw hashMismatch(pending.id);
}

/**
 * Three unresolved payments per network, `signed` and `x402` together, is the bound. It is
 * checked before the append, so this payment is not counted against itself.
 *
 * @param {string} home @param {Date} now @param {Cluster} cluster @param {string} network
 * @returns {void}
 */
function boundOpenRows(home, now, cluster, network) {
  const open = fold(readRows(home), now, cluster).openRows
    .filter((row) => row.cluster === cluster && row.network === network);
  if (open.length >= OPEN_ROW_LIMIT) throw tooManyOpenRows(network, OPEN_ROW_LIMIT);
}
