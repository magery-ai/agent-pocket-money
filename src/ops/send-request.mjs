import { readRows } from '../ledger/append.mjs';
import { withLock } from '../ledger/lock.mjs';
import { countOpen, createPending, findPendingByIntentHash } from '../ledger/pending.mjs';
import { resolve } from '../ledger/resolve.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { UsageError } from '../shared/errors.mjs';
import { newUlid } from '../shared/id.mjs';
import { intentHash } from '../shared/json.mjs';
import { estimateAndCheck } from './send-assess.mjs';
import {
  REQUEST_CAP,
  createdResult,
  findOpenMatch,
  pendingResult,
  reBroadcastResult,
  tooManyRequests,
} from './send-match.mjs';
import { withResultCluster } from './send-result.mjs';
import { handleBroadcastError } from './send-outcome.mjs';
import { termsFor } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('./send-match.mjs').ApprovalResult} ApprovalResult */
/** @typedef {ApprovalResult & { cluster: Cluster }} RequestResult */

/**
 * The request path behind `confirm` and `allowlist` (§11.2): validate terms and
 * policy, resolve open rows, re-broadcast an identical open send, run the money
 * guards, then dedupe, bound and create exactly one pending request. It never
 * signs.
 *
 * @param {{ home: string, network: string, asset: string, to: string, amount: string,
 *   adapters: Adapters, now?: Date, cluster: Cluster }} args
 * @returns {Promise<RequestResult>}
 */
export async function requestSend({
  home, network, asset, to, amount, adapters, now = new Date(), cluster,
}) {
  const policy = loadPolicy(home);
  if (policy.mode !== 'confirm' && policy.mode !== 'allowlist') throw autoNotAvailable(policy.mode);
  const target = termsFor({ cluster, network, asset, to, amount, adapters });
  const intent = {
    cluster,
    network: target.network,
    asset: target.asset.symbol,
    to: target.to,
    amount: target.amount,
  };
  const hash = intentHash(intent);

  await resolve(home, adapters, now, cluster);
  const early = await withLock(home, async () => {
    const row = findOpenMatch(readRows(home), matchTarget(target, cluster), now);
    if (row === null) return null;
    return reBroadcast(home, row, adapters, now, cluster, policy.mode);
  });
  if (early !== null) return early;

  const { feeEstimate } = await estimateAndCheck({ home, policy, target, now, cluster });

  return withLock(home, async () => {
    const concurrent = findOpenMatch(readRows(home), matchTarget(target, cluster), now);
    if (concurrent !== null) {
      return reBroadcast(home, concurrent, adapters, now, cluster, policy.mode);
    }
    const existing = findPendingByIntentHash(home, hash, cluster, now);
    if (existing !== null) return pendingResult(existing);
    if (countOpen(home, now) >= REQUEST_CAP) throw tooManyRequests(home, now);
    const pending = createPending(home, {
      id: newUlid(now),
      now,
      intent,
      feeEstimate: feeEstimate.amount,
      feeAsset: feeEstimate.asset.symbol,
      policyMode: policy.mode,
    });
    return createdResult(pending);
  });
}

/**
 * Re-broadcast an identical open row and classify a failed send exactly like
 * the auto path (§12): any broadcast error on a re-broadcast stays unknown (5,
 * row open), because a definitive rejection is not provable after signing
 * (ruling R37).
 *
 * @param {string} home
 * @param {import('../ledger/schema.mjs').SignedRow} row
 * @param {Adapters} adapters
 * @param {Date} now
 * @param {Cluster} cluster
 * @param {PolicyMode} mode
 * @returns {Promise<ApprovalResult>}
 */
async function reBroadcast(home, row, adapters, now, cluster, mode) {
  try {
    await adapters[row.network].broadcast(row.raw);
  } catch (error) {
    try {
      handleBroadcastError({
        home, row, now, requestId: null, mode, error, replay: true,
      });
    } catch (wrapped) {
      throw withResultCluster(wrapped, cluster);
    }
  }
  return reBroadcastResult(row, mode);
}

/**
 * @param {import('./send-terms.mjs').Terms} target
 * @param {Cluster} cluster
 * @returns {import('./send-match.mjs').Target}
 */
function matchTarget(target, cluster) {
  return {
    cluster,
    network: target.network,
    asset: target.asset.symbol,
    to: target.to,
    units: target.units,
    decimals: target.asset.decimals,
  };
}

/** @param {PolicyMode} mode @returns {UsageError} */
function autoNotAvailable(mode) {
  return new UsageError(
    'usage',
    'usage: auto mode sends directly; requestSend requires confirm or allowlist mode',
    { mode },
  );
}
