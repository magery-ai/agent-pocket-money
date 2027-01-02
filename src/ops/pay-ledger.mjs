import { appendRow, readRows } from '../ledger/append.mjs';
import { isTerms } from '../ledger/fold.mjs';
import { failedRow, settledRow, x402Row } from '../ledger/schema.mjs';
import { ApprovalUnusable, Reverted } from '../shared/errors.mjs';
import { newUlid } from '../shared/id.mjs';
import { windowFor } from '../x402/window.mjs';
import { openPayment } from './pay-outcome.mjs';
import { viewOf } from './pay-result.mjs';

/** @typedef {import('../cli/render/pay.mjs').PayView} PayView */
/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').X402Row} X402Row */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('./pay-quote.mjs').PayQuote} PayQuote */

/**
 * Append the terms before anything is signed, so the ledger holds what the wallet committed to
 * even if the process dies on the way to the seller (design: x402 §5). The window comes from
 * the offer, so the row and the payload expire at the same second.
 *
 * @param {{ home: string, cluster: Cluster, now: Date, quote: PayQuote,
 *   approvalId: string | undefined }} input
 * @returns {X402Row}
 */
export function reserveRow({ home, cluster, now, quote, approvalId }) {
  const seconds = Math.floor(now.getTime() / 1000);
  const { candidate } = quote;
  const window = windowFor(candidate.row.family, seconds, candidate.accept.maxTimeoutSeconds);
  const row = x402Row({
    id: newUlid(now),
    ts: now.toISOString(),
    cluster,
    network: quote.candidate.row.network,
    asset: /** @type {'USDC'} */ (quote.usdc.symbol),
    amount: quote.amount,
    to: quote.candidate.payTo,
    fee: '0',
    feeAsset: quote.native.symbol,
    host: quote.target.host,
    url: quote.target.url,
    validBefore: new Date(window * 1000).toISOString(),
    ...(approvalId === undefined ? {} : { approvalId }),
  });
  appendRow(home, row);
  return row;
}

/**
 * The answer for an approval the ledger already spent (§7 invariant 6): the row written at that
 * time is the only record, and a second signature is never made. A settled row reports what it
 * settled as, a failed one says so, and a row whose window passed is unusable rather than
 * unknown, because nothing can still happen to it.
 *
 * @param {string} home @param {string} id @param {PolicyMode} mode @param {Date} now
 * @returns {PayView | null}
 */
export function spentPay(home, id, mode, now) {
  const rows = readRows(home);
  const found = rows.find((entry) => entry.type === 'x402' && entry.approvalId === id);
  if (found === undefined) return null;
  const row = /** @type {X402Row} */ (found);
  const view = viewOf(row, mode, id);
  const answer = rows.find((entry) => !isTerms(entry) && entry.ref === row.id);
  if (answer?.type === 'settled') return { ...view, outcome: 'settled', hash: answer.hash };
  if (answer?.type === 'failed') throw spentFailure(row, view, answer);
  if (answer !== undefined) throw spentClosed(row, id, answer);
  throw openPayment(row, view, 'already-paid', `request ${id} was already paid`);
}

/**
 * @param {X402Row} row @param {PayView} view @param {import('../ledger/schema.mjs').FailedRow} answer
 * @returns {never}
 */
function spentFailure(row, view, answer) {
  throw new Reverted(
    'payment-failed',
    `failed: ${row.host} did not settle request ${/** @type {string} */ (row.approvalId)}`
      + ` (${answer.error})`,
    { id: row.id, reason: answer.error, result: { ...view, outcome: /** @type {const} */ ('failed') } },
  );
}

/**
 * The row is closed: the window passed or a human revoked it. Nothing is signed for
 * it now, and no retry exists. Whether the money left is not knowable here — a
 * silent seller may have redeemed an `x402` authorization, and `fold` keeps that
 * amount counted against its day for exactly that reason (design: x402 §11).
 *
 * @param {X402Row} row @param {string} id @param {Row} answer @returns {never}
 */
function spentClosed(row, id, answer) {
  const said = answer.type === 'expired' ? 'its payment window passed' : 'it was revoked';
  throw new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} is already spent and ${said}; nothing was signed; `
      + 'run: agent-pocket-money history',
    { id: row.id, cause: answer.type, validBefore: row.validBefore },
  );
}
