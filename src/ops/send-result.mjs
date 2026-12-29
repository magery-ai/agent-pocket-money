import { withLock } from '../ledger/lock.mjs';

/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {'settled' | 'failed' | 'unknown'} Outcome */
/**
 * @typedef {object} SendResult
 * @property {'confirm' | 'allowlist' | 'auto'} mode the policy mode of the send
 * @property {string | null} requestId
 * @property {string} hash
 * @property {Outcome} outcome
 * @property {Cluster} cluster
 * @property {string} network
 * @property {string} asset
 * @property {string} amount
 * @property {string} fee
 * @property {string} feeAsset
 */

/**
 * The §8.1 result object: no raw bytes, no key material.
 *
 * @param {SignedRow} row
 * @param {string | null} requestId
 * @param {Outcome} outcome
 * @param {'confirm' | 'allowlist' | 'auto'} [mode]
 * @returns {SendResult}
 */
export function resultFor(row, requestId, outcome, mode = 'confirm') {
  return {
    mode,
    requestId,
    hash: row.hash,
    outcome,
    cluster: row.cluster,
    network: row.network,
    asset: row.asset,
    amount: row.amount,
    fee: row.fee,
    feeAsset: row.feeAsset,
  };
}

/**
 * The broadcast helpers throw typed errors that carry their result object in
 * `detail.result` (exit 5/8/9). Those results are built before this task's
 * cluster exists on the ledger row, so the boundary attaches the active cluster
 * here; an error without a result, or one that already carries a cluster, is
 * returned unchanged.
 *
 * @param {unknown} error
 * @param {Cluster} cluster
 * @returns {unknown}
 */
export function withResultCluster(error, cluster) {
  if (typeof error !== 'object' || error === null) return error;
  const carrier = /** @type {{ detail?: Record<string, unknown> }} */ (error);
  const result = carrier.detail?.result;
  if (typeof result !== 'object' || result === null || 'cluster' in result) return error;
  carrier.detail = { ...carrier.detail, result: { ...result, cluster } };
  return error;
}

/**
 * Run `fn` under the state lock, attaching the active cluster to any thrown
 * result object before the boundary error propagates.
 *
 * @template T
 * @param {string} home
 * @param {Cluster} cluster
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function lockedWithCluster(home, cluster, fn) {
  return withLock(home, async () => {
    try {
      return await fn();
    } catch (error) {
      throw withResultCluster(error, cluster);
    }
  });
}
