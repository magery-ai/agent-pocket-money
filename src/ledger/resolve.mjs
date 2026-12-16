import { expiryMsFor } from '../net/index.mjs';
import { newUlid } from '../shared/id.mjs';
import { appendRow, readRows } from './append.mjs';
import { fold } from './fold.mjs';
import { withLock } from './lock.mjs';
import { expiredRow, failedRow, settledRow } from './schema.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('./schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./schema.mjs').ResolutionRow} ResolutionRow */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {'settled' | 'failed' | 'unknown'} Outcome */

/**
 * The lazy resolution pass (§11.3): under the state-wide lock, ask the chain
 * about every still-open `signed` row and append exactly one resolution row
 * where the chain now answers. Append-only and idempotent: rows already
 * resolved by a prior pass are no longer open, so they are never resolved
 * twice. Only writes call this; no read-only command does.
 *
 * @param {string} home
 * @param {Adapters} adapters
 * @param {Date} now
 * @param {Cluster} cluster
 * @returns {Promise<void>}
 */
export async function resolve(home, adapters, now, cluster) {
  return withLock(home, () => resolveLocked(home, adapters, now, cluster));
}

/**
 * The same resolution pass without taking the lock. Callers that already hold
 * `state.lock` (the execution path) use this to avoid nesting a second lock.
 *
 * @param {string} home
 * @param {Adapters} adapters
 * @param {Date} now
 * @param {Cluster} cluster
 * @returns {Promise<void>}
 */
export async function resolveLocked(home, adapters, now, cluster) {
  const { openRows } = fold(readRows(home), now, cluster);
  for (const row of openRows) {
    if (row.cluster !== cluster) continue;
    const outcome = await adapters[row.network].statusOf(row.hash);
    const resolution = resolutionFor(row, outcome, now);
    if (resolution !== null) appendRow(home, resolution);
  }
}

/**
 * Map one chain answer to the single row it justifies, or `null` to leave the
 * reservation open. Solana's blockhash window is the only expiry; a Base row
 * never expires on "no record" (§10.2, §11.3).
 *
 * @param {SignedRow} row
 * @param {Outcome} outcome
 * @param {Date} now
 * @returns {ResolutionRow | null}
 */
function resolutionFor(row, outcome, now) {
  const fields = { id: newUlid(now), ts: now.toISOString(), ref: row.id };
  if (outcome === 'settled') return settledRow({ ...fields, hash: row.hash });
  if (outcome === 'failed') return failedRow({ ...fields, error: 'reverted' });
  if (outcome === 'unknown' && pastExpiry(row, now)) {
    return expiredRow({ ...fields, reason: 'blockhash-expired' });
  }
  return null;
}

/**
 * @param {SignedRow} row
 * @param {Date} now
 * @returns {boolean}
 */
function pastExpiry(row, now) {
  const window = expiryMsFor(row.network);
  return window !== null && now.getTime() - Date.parse(row.ts) >= window;
}
