import { withLock } from '../ledger/lock.mjs';
import { cancelPending } from '../ledger/pending.mjs';

/**
 * Cancel one pending request (§11.2). The lock is taken, then exactly one file
 * is read and unlinked by `cancelPending`; the terms come from that row so a
 * `--json` caller can report what was cancelled. An approved request is
 * cancellable: the approval dies with the file. An expired one is refused
 * `12` and is left on disk for `pending` to unlink lazily.
 *
 * @param {{ home: string, id: string, now?: Date }} args
 * @returns {Promise<{ id: string, cancelled: true, cluster: string, network: string, asset: string, amount: string }>}
 */
export async function cancelRequest({ home, id, now = new Date() }) {
  return withLock(home, () => {
    const row = cancelPending(home, id, now);
    return {
      id: row.id,
      cancelled: /** @type {true} */ (true),
      cluster: row.cluster,
      network: row.network,
      asset: row.asset,
      amount: row.amount,
    };
  });
}
