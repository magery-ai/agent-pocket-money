import { expiryMsFor } from '../net/index.mjs';
import { newUlid } from '../shared/id.mjs';
import { appendRow, readRows } from './append.mjs';
import { fold } from './fold.mjs';
import { withLock } from './lock.mjs';
import { expiredRow, failedRow, settledRow } from './schema.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('./schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./schema.mjs').X402Row} X402Row */
/** @typedef {import('./schema.mjs').ResolutionRow} ResolutionRow */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {'settled' | 'failed' | 'unknown'} Outcome */

/**
 * The lazy resolution pass (§11.3): under the state-wide lock, ask the chain
 * about every still-open `signed` row and append exactly one resolution row
 * where the chain now answers. An open `x402` row gets no chain call — its
 * transaction is the seller's to broadcast — and only its own window resolves
 * it. Append-only and idempotent: rows already resolved by a prior pass are no
 * longer open, so they are never resolved twice. Only writes call this; no
 * read-only command does.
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
    const resolution = row.type === 'x402' ? windowFor(row, now) : await chainFor(row, adapters, now);
    if (resolution !== null) appendRow(home, resolution);
  }
}

/**
 * The chain ask for a `signed` row: this wallet broadcast it, so the answer is
 * whatever the chain now says about that hash.
 *
 * @param {SignedRow} row
 * @param {Adapters} adapters
 * @param {Date} now
 * @returns {Promise<ResolutionRow | null>}
 */
async function chainFor(row, adapters, now) {
  return resolutionFor(row, await adapters[row.network].statusOf(row.hash), now);
}

/**
 * An x402 row is never asked about on a chain (design: x402 §5). The seller built
 * and broadcast the transaction, and their settlement header is the only answer
 * this wallet gets; `pay` records that itself. A pass sees an unanswered row, so
 * time resolves it: once `validBefore` has passed this client stops treating the
 * payment as redeemable and appends `expired`, which takes the row out of the open
 * set. The amount is not given back — `fold` keeps it in that day's total, because
 * the seller may have redeemed it and there is nothing here to ask (x402 §11).
 *
 * @param {X402Row} row
 * @param {Date} now
 * @returns {ResolutionRow | null}
 */
function windowFor(row, now) {
  if (now.getTime() < Date.parse(row.validBefore)) return null;
  return expiredRow({
    id: newUlid(now),
    ts: now.toISOString(),
    ref: row.id,
    reason: 'x402-window-passed',
  });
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
