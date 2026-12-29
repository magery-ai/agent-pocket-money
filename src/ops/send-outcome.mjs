import { appendRow, readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { failedRow, settledRow } from '../ledger/schema.mjs';
import { ChainError, Reverted, UnknownOutcome } from '../shared/errors.mjs';
import { newUlid } from '../shared/id.mjs';
import { sleep } from '../shared/sleep.mjs';
import { resultFor } from './send-result.mjs';

export { resultFor };

/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('./send-result.mjs').Outcome} Outcome */
/** @typedef {import('./send-result.mjs').SendResult} SendResult */

/**
 * Report what the chain says after a successful broadcast (design §11.2 step 10
 * and ruling R27). Called under a caller-held state lock.
 *
 * @param {{ home: string, row: SignedRow, adapter: ChainAdapter, now: Date,
 *   requestId: string | null, mode: 'confirm' | 'allowlist' | 'auto',
 *   wait?: (ms: number) => Promise<void> }} input
 * @returns {Promise<SendResult>}
 */
export async function broadcastOutcome({
  home, row, adapter, now, requestId, mode, wait = sleep,
}) {
  /** @type {Outcome} */
  let outcome = 'unknown';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      outcome = await adapter.statusOf(row.hash);
    } catch {
      outcome = 'unknown';
    }
    if (outcome === 'settled' || outcome === 'failed') break;
    if (attempt < 2) await wait(1000);
  }
  if (outcome === 'settled') {
    appendRow(home, settledRow({
      id: newUlid(now), ts: now.toISOString(), ref: row.id, hash: row.hash,
    }));
    return resultFor(row, requestId, 'settled', mode);
  }
  if (outcome === 'failed') {
    appendRow(home, failedRow({
      id: newUlid(now), ts: now.toISOString(), ref: row.id, error: 'reverted',
    }));
    throw new Reverted(
      'reverted',
      `reverted: transaction ${row.hash} failed on chain`,
      { hash: row.hash, result: resultFor(row, requestId, 'failed', mode) },
    );
  }
  throw unknownOutcome(row, requestId, mode);
}
/**
 * Map a broadcast throw (rulings R29/R27/R37): only a ChainError carrying
 * `detail.definitive === true` on a fresh signature is a node rejection; every
 * other throw stays an unknown outcome and leaves the row open. A definitive
 * rejection records one failed row unless the row is already resolved, then
 * carries the result object on the thrown error. A re-broadcast of an existing
 * row is never provably rejected (`nonce too low` usually means already mined),
 * so it is always unknown, even when the adapter says definitive.
 *
 * @param {{ home: string, row: SignedRow, now: Date,
 *   requestId: string | null, mode: 'confirm' | 'allowlist' | 'auto', error: unknown,
 *   replay?: boolean }} input
 * @returns {never}
 */
export function handleBroadcastError({
  home, row, now, requestId, mode, error, replay = false,
}) {
  if (isDefinitive(error) && !replay) {
    recordNodeRejection(home, row, now);
    throw attachRejection(error, row, requestId, mode);
  }
  throw unknownOutcome(row, requestId, mode);
}

/**
 * @param {unknown} error
 * @returns {error is ChainError}
 */
function isDefinitive(error) {
  return error instanceof ChainError && error.detail.definitive === true;
}

/**
 * Append one failed row for a definitive node rejection. A row already resolved
 * by a prior pass is never resolved twice.
 *
 * @param {string} home
 * @param {SignedRow} row
 * @param {Date} now
 * @returns {void}
 */
function recordNodeRejection(home, row, now) {
  const state = fold(readRows(home), now, row.cluster).stateOf.get(row.id);
  if (state !== undefined && state !== 'open') return;
  appendRow(home, failedRow({
    id: newUlid(now), ts: now.toISOString(), ref: row.id, error: 'node rejected',
  }));
}

/**
 * @param {ChainError} error
 * @param {SignedRow} row
 * @param {string | null} requestId
 * @param {'confirm' | 'allowlist' | 'auto'} mode
 * @returns {ChainError}
 */
function attachRejection(error, row, requestId, mode) {
  error.detail = {
    ...error.detail,
    hash: row.hash,
    result: resultFor(row, requestId, 'failed', mode),
  };
  return error;
}

/**
 * @param {SignedRow} row
 * @param {string | null} requestId
 * @param {'confirm' | 'allowlist' | 'auto'} mode
 * @returns {UnknownOutcome}
 */
function unknownOutcome(row, requestId, mode) {
  return new UnknownOutcome(
    'unknown-outcome',
    `unknown: outcome of transaction ${row.hash} is unknown; `
      + `run: agent-pocket-money status ${row.hash}`,
    { hash: row.hash, result: resultFor(row, requestId, 'unknown', mode) },
  );
}
