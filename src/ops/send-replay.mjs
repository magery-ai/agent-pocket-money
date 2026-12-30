import { fold } from '../ledger/fold.mjs';
import { deletePending } from '../ledger/pending.mjs';
import { Reverted, UsageError } from '../shared/errors.mjs';
import { unknownConsumed } from './send-errors.mjs';
import { resultFor } from './send-result.mjs';
import { broadcastSignedRow } from './send-sign.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./send-sign.mjs').SendResult} SendResult */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */

/**
 * The crash-recovery path (§11.2 step 1). `resolveLocked` has already appended
 * any resolution row the chain now justifies, so the state here is current. A row
 * the human revoked is never replayed: it exits 2 naming the revoke.
 *
 * @param {{ home: string, row: SignedRow, rows: Row[], id: string,
 *   adapters: Adapters, now: Date, cluster: Cluster, mode: PolicyMode }} input
 * @returns {Promise<SendResult & { cluster: Cluster }>}
 */
export async function replayConsumed({ home, row, rows, id, adapters, now, cluster, mode }) {
  deletePending(home, id);
  const state = fold(rows, now, cluster).stateOf.get(row.id);
  if (state === 'settled') return { ...resultFor(row, id, 'settled', mode), cluster };
  if (state === 'failed') {
    throw new Reverted(
      'reverted',
      `reverted: transaction ${row.hash} failed on chain`,
      { hash: row.hash, result: { ...resultFor(row, id, 'failed', mode), cluster } },
    );
  }
  if (state === 'revoked') {
    throw new UsageError(
      'usage',
      `usage: request ${id} is revoked; ${row.to} is no longer an allowed payee; nothing was broadcast by this command`,
      { id, hash: row.hash, to: row.to },
    );
  }
  if (state !== 'open') throw unknownConsumed(row, id, mode);
  const sent = await broadcastSignedRow({ home, row, adapters, now, requestId: id, mode });
  return { ...sent, cluster };
}
