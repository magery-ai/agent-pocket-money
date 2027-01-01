import { appendRow } from '../ledger/append.mjs';
import { failedRow, settledRow } from '../ledger/schema.mjs';
import { Reverted, UnknownOutcome } from '../shared/errors.mjs';
import { newUlid } from '../shared/id.mjs';
import { readSettlement } from '../x402/settle.mjs';
import { answered } from './pay-result.mjs';

/** @typedef {import('../cli/render/pay.mjs').PayView} PayView */
/** @typedef {import('../ledger/schema.mjs').X402Row} X402Row */
/** @typedef {import('../x402/http.mjs').HttpResponse} HttpResponse */

/**
 * Record the seller's answer and report it. `settled` and `failed` append exactly one
 * resolution row; anything else appends nothing and leaves the row to its window. A settled
 * payment keeps its exit `0` whatever the HTTP status: the money moved, and the body is the
 * seller's business (design: x402 §7).
 *
 * @param {{ home: string, now: Date, row: X402Row, view: PayView, paid: HttpResponse }} input
 * @returns {PayView}
 */
export function settleRow({ home, now, row, view, paid }) {
  const settlement = readSettlement(paid.status, paid.headers, paid.bodyText);
  const answer = answered(view, paid.status, paid.bodyText, paid.truncated);
  const fields = { id: newUlid(now), ts: now.toISOString(), ref: row.id };
  if (settlement.kind === 'settled') {
    const hash = /** @type {string} */ (settlement.transaction);
    appendRow(home, settledRow({ ...fields, hash }));
    return { ...answer, outcome: /** @type {const} */ ('settled'), hash };
  }
  if (settlement.kind === 'failed') {
    const reason = /** @type {string} */ (settlement.errorReason);
    appendRow(home, failedRow({ ...fields, error: reason }));
    throw new Reverted('payment-failed', `failed: ${row.host} did not settle this payment (${reason})`, {
      id: row.id, reason, result: { ...answer, outcome: /** @type {const} */ ('failed') },
    });
  }
  throw openPayment(row, answer, settlement.reason, 'the seller gave no settlement answer');
}

/**
 * The one message for every unanswered row: the row is open, it names the instant it stops
 * holding the limit, and it points at `history --unresolved` instead of promising a retry that
 * would sign a second payment (design: x402 §7). It never says `status <hash>`, because until
 * the seller settles there is no hash to ask about.
 *
 * @param {X402Row} row @param {PayView} view @param {string | null} reason @param {string} said
 * @returns {UnknownOutcome}
 */
export function openPayment(row, view, reason, said) {
  return new UnknownOutcome(
    'unknown-outcome',
    `unknown: ${said}; ${row.amount} ${row.asset} to ${row.host} stays unresolved until `
      + `${row.validBefore}; run: agent-pocket-money history --unresolved`,
    { id: row.id, cause: reason ?? 'no-settlement-response', validBefore: row.validBefore, result: view },
  );
}
