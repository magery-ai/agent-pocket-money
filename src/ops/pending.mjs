import { withLock } from '../ledger/lock.mjs';
import {
  deletePending,
  isExpired,
  listPending as listPendingFiles,
  pendingKind,
  readPending,
} from '../ledger/pending.mjs';

/** @typedef {import('../ledger/pending.mjs').PendingRequest} PendingRequest */

/**
 * @typedef {object} PendingView
 * @property {string} id
 * @property {string} cluster
 * @property {string} network
 * @property {string} asset
 * @property {string} amount
 * @property {string} to
 * @property {string} expiresAt
 * @property {boolean} approved
 * @property {'x402'} [kind]
 * @property {string} [host]
 * @property {string} [url]
 * @property {'GET' | 'POST'} [method]
 */

/**
 * The read-only `pending` view (§8.1, §11.2). Listing takes no lock, so it
 * never blocks a writer. Only when expired files exist does it take the lock
 * and unlink them; live requests are read, never written. Rows come back in
 * ULID (oldest-first) order.
 *
 * @param {{ home: string, now?: Date }} args
 * @returns {Promise<{ requests: PendingView[] }>}
 */
export async function listPending({ home, now = new Date() }) {
  const rows = listPendingFiles(home);
  const expired = rows.filter((row) => isExpired(row, now));
  if (expired.length > 0) {
    await withLock(home, () => {
      for (const row of expired) unlinkIfExpired(home, row, now);
    });
  }
  return { requests: rows.filter((row) => !isExpired(row, now)).map(toView) };
}

/**
 * Re-read under the lock before unlinking, so a file that is no longer expired
 * (or no longer readable) is never deleted.
 *
 * @param {string} home
 * @param {PendingRequest} row
 * @param {Date} now
 * @returns {void}
 */
function unlinkIfExpired(home, row, now) {
  /** @type {PendingRequest} */ let fresh;
  try {
    fresh = readPending(home, row.id);
  } catch {
    return;
  }
  if (isExpired(fresh, now)) deletePending(home, row.id);
}

/**
 * @param {PendingRequest} row
 * @returns {PendingView}
 */
function toView(row) {
  const terms = {
    id: row.id,
    cluster: row.cluster,
    network: row.network,
    asset: row.asset,
    amount: row.amount,
    to: row.to,
    expiresAt: row.expiresAt,
    approved: row.approvedAt !== undefined,
  };
  if (pendingKind(row) !== 'x402') return terms;
  return {
    ...terms, kind: /** @type {'x402'} */ ('x402'), host: row.host, url: row.url,
    method: /** @type {'GET' | 'POST'} */ (row.method),
  };
}
