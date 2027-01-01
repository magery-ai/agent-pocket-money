import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { withLock } from '../ledger/lock.mjs';
import { approvePending, deletePending, isExpired, listPending, openPending, pendingKind } from '../ledger/pending.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { UsageError } from '../shared/errors.mjs';
import { confirmAmount } from './approve-amount.mjs';
import { clusterMismatch } from './send-errors.mjs';

/** @typedef {import('../cli/render/approve.mjs').ApproveView} ApproveView */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../ledger/pending.mjs').PendingKind} PendingKind */

/**
 * Approve one pending request (§11.2). The lock is taken first; expired files
 * are unlinked lazily under it, then the target is opened, the policy and
 * ledger are read, and the consent is checked. `--code` compares the pending
 * row's one-time code; without it the human types the amount. A mismatch
 * writes nothing. This op never signs, resolves no chain truth, reads no key,
 * and touches no network.
 *
 * @param {{ home: string, id: string, prompt?: (view: ApproveView) => Promise<string>, code?: string,
 *   now?: Date, cluster: Cluster }} args
 * @returns {Promise<{ id: string, approved: true, cluster: Cluster, kind: PendingKind }>}
 */
export async function approveRequest({ home, id, prompt, code, now = new Date(), cluster }) {
  return withLock(home, async () => {
    unlinkExpired(home, now);
    const row = openPending(home, id, now);
    if (row.cluster !== cluster) throw clusterMismatch(row.cluster, cluster, id);
    const policy = loadPolicy(home);
    const { byAsset, openRows } = fold(readRows(home), now, cluster);

    if (code !== undefined) {
      if (!codeMatches(code, row.code)) throw codeMismatch(row.id);
    } else {
      await confirmAmount({ row, prompt, policy, byAsset, openRows });
    }

    approvePending(home, row.id, now);
    return { id: row.id, approved: /** @type {true} */ (true), cluster: row.cluster, kind: pendingKind(row) };
  });
}

/**
 * The code is a consent token, so it is matched case-insensitively after
 * trimming; a mangled paste is a false mismatch, not a security signal.
 *
 * @param {string} given
 * @param {string} actual
 * @returns {boolean}
 */
function codeMatches(given, actual) {
  return given.trim().toUpperCase() === actual;
}

/** @param {string} id @returns {UsageError} */
function codeMismatch(id) {
  return new UsageError(
    'code-mismatch',
    `usage: code does not match request ${id}; nothing was approved`,
    { id },
  );
}

/**
 * Every expired request is inert; unlinking it here is the lazy deletion the
 * design promises. Only expired files are removed, never a live request.
 *
 * @param {string} home
 * @param {Date} now
 * @returns {void}
 */
function unlinkExpired(home, now) {
  for (const row of listPending(home)) {
    if (isExpired(row, now)) deletePending(home, row.id);
  }
}
