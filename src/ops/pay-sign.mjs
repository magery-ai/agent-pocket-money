import { deletePending } from '../ledger/pending.mjs';
import { InternalError } from '../shared/errors.mjs';
import { HEADER_MAX_BYTES, PAYMENT_SIGNATURE, encodeHeader } from '../x402/headers.mjs';
import { httpRequest, settleTimeoutMs } from '../x402/http.mjs';
import { reserveRow } from './pay-ledger.mjs';
import { openPayment, settleRow } from './pay-outcome.mjs';
import { USER_AGENT } from './pay-quote.mjs';
import { viewOf } from './pay-result.mjs';
import { buildPayment } from '../x402/sign.mjs';
import { readKeyHex } from './send-terms.mjs';

/** @typedef {import('../ledger/schema.mjs').X402Row} X402Row */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../net/solana/rpc.mjs').LatestBlockhash} LatestBlockhash */
/** @typedef {import('../x402/http.mjs').FetchLike} FetchLike */
/** @typedef {import('../x402/http.mjs').HttpResponse} HttpResponse */
/** @typedef {import('./pay-quote.mjs').PayQuote} PayQuote */

/**
 * Key, ledger, approval, signature, request, answer — in that order. The key is read before the
 * row exists so a wallet with no key spends nothing, and the row exists before the key is used
 * so a payment is never signed without a record (design: x402 §7). Called under a caller-held
 * state lock; it never takes one itself.
 *
 * @param {{ home: string, cluster: Cluster, now: Date, fetchImpl: FetchLike, quote: PayQuote,
 *   approvalId: string | undefined, getBlockhash: (() => Promise<LatestBlockhash>) | undefined }} input
 * @returns {Promise<import('../cli/render/pay.mjs').PayView>}
 */
export async function signAndPay({ home, cluster, now, fetchImpl, quote, approvalId, getBlockhash }) {
  const keyHex = readKeyHex(home, cluster, quote.candidate.row.network);
  const row = reserveRow({ home, cluster, now, quote, approvalId });
  if (approvalId !== undefined) deletePending(home, approvalId);
  const view = viewOf(row, quote.policy.mode, approvalId ?? null);
  const paid = await requestPayment({ home, now, fetchImpl, quote, row, view, keyHex, getBlockhash });
  return settleRow({ home, now, row, view, paid });
}

/**
 * The paid request: the same endpoint, the same method, the payment in `PAYMENT-SIGNATURE` and
 * nothing else. Once the row exists every failure is an unknown outcome — a payment that could
 * not be signed is still a payment the ledger says was attempted, and only the seller can say
 * whether it was spent (design: x402 §7).
 *
 * @param {{ home: string, now: Date, fetchImpl: FetchLike, quote: PayQuote, row: X402Row,
 *   view: import('../cli/render/pay.mjs').PayView, keyHex: string,
 *   getBlockhash: (() => Promise<LatestBlockhash>) | undefined }} input
 * @returns {Promise<HttpResponse>}
 */
async function requestPayment({ now, fetchImpl, quote, row, view, keyHex, getBlockhash }) {
  /** @type {string} */ let header;
  try {
    const built = await buildPayment({
      candidate: quote.candidate,
      seedHex: keyHex,
      now: Math.floor(now.getTime() / 1000),
      resource: quote.resource,
      getBlockhash,
    });
    header = encodeHeader(built.payment);
  } catch (error) {
    if (error instanceof InternalError) throw error;
    throw openPayment(row, view, 'payment-not-signed', 'the payment could not be signed');
  }
  if (header.length > HEADER_MAX_BYTES) {
    throw openPayment(row, view, 'payment-header-too-large', 'the signed payment is too large to send');
  }
  return sendPayment({ now, fetchImpl, quote, row, view, header });
}

/**
 * @param {{ now: Date, fetchImpl: FetchLike, quote: PayQuote, row: X402Row,
 *   view: import('../cli/render/pay.mjs').PayView, header: string }} input
 * @returns {Promise<HttpResponse>}
 */
async function sendPayment({ now, fetchImpl, quote, row, view, header }) {
  /** @type {HttpResponse} */ let paid;
  try {
    paid = await httpRequest({
      url: row.url,
      method: quote.target.method,
      body: quote.target.body,
      headers: { 'user-agent': USER_AGENT, [PAYMENT_SIGNATURE]: header },
      fetchImpl,
      timeoutMs: settleTimeoutMs(quote.candidate.accept.maxTimeoutSeconds),
    });
  } catch (error) {
    if (error instanceof InternalError) throw error;
    throw openPayment(row, view, 'seller-unreachable', 'the seller did not answer the paid request');
  }
  if (paid.redirected) {
    throw openPayment(row, view, 'redirect', 'the seller redirected the paid request');
  }
  return paid;
}
