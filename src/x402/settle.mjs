import { PAYMENT_RESPONSE, decodeHeader, pickHeader } from './headers.mjs';
import { printableLine } from '../shared/printable.mjs';

/**
 * The settlement answer (design: x402 §3.3). Exactly three kinds come out of this
 * function, and they are the only kinds the ledger and the exit codes know:
 * `settled` means the seller says the money moved, `failed` means the seller says
 * it did not, `unknown` means APM cannot tell. It reads the `PAYMENT-RESPONSE`
 * header and nothing else, so a body that looks like an answer is not one.
 *
 * Every string that comes out of here is the seller's own text, so every one of
 * them passes through `printableLine` at this boundary: a transaction id or a
 * reason that reaches the ledger or stdout has already lost newlines, control
 * characters and length. A `transaction` that is nothing but control characters is
 * no transaction, and an `errorReason` that prints as nothing is replaced by the
 * reason this tool owns.
 *
 * @typedef {object} Settlement
 * @property {'settled' | 'failed' | 'unknown'} kind
 * @property {string | null} transaction the seller's transaction id, on `settled`
 * @property {string | null} errorReason the seller's own reason, on `failed`
 * @property {string | null} reason why APM cannot tell, on `unknown`
 */

const PENDING = 'settlement_pending';

/**
 * @param {number} status
 * @param {unknown} headers
 * @param {unknown} [_body] a body is never an answer
 * @returns {Settlement}
 */
export function readSettlement(status, headers, _body) {
  const raw = pickHeader(headers, PAYMENT_RESPONSE);
  if (raw === null) return unknown(answerless(status));
  const answer = decodeHeader(raw);
  if (answer === null) return unknown('settlement-response-invalid');
  if (answer.success === true) {
    const transaction = printableLine(answer.transaction);
    if (transaction === '') return unknown('settlement-no-transaction');
    if (answer.errorReason === PENDING) return unknown('settlement-pending');
    return { kind: 'settled', transaction, errorReason: null, reason: null };
  }
  if (answer.success === false) {
    const reason = printableLine(answer.errorReason) || 'settlement-failed';
    return { kind: 'failed', transaction: null, errorReason: reason, reason: null };
  }
  return unknown('settlement-response-invalid');
}

/**
 * No answer header. A `402` here is the seller asking to be paid again, which is a
 * different silence from a `200` that never mentioned the payment at all, and the
 * two are worth naming apart in the row.
 *
 * @param {number} status
 * @returns {string}
 */
function answerless(status) {
  if (status === 402) return 'second-challenge';
  return 'no-settlement-response';
}

/**
 * @param {string} reason
 * @returns {Settlement}
 */
function unknown(reason) {
  return { kind: 'unknown', transaction: null, errorReason: null, reason };
}
