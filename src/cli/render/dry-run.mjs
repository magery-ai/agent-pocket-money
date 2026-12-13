import { networkLabel } from './format.mjs';

/** @typedef {import('../../ops/send-dry-run.mjs').DryRunQuote} DryRunQuote */

/**
 * The dry-run quote block: the same terms labels a confirm send prints, with
 * the fee estimate and an explicit verdict. Nothing is signed, so there is no
 * request id, hash or expiry.
 *
 * @param {DryRunQuote} quote
 * @returns {string}
 */
export function renderDryRunHuman(quote) {
  return [
    `network: ${quote.network} (${networkLabel(quote.network)})`,
    `asset:   ${quote.asset}`,
    `to:      ${quote.to}`,
    `amount:  ${quote.amount}`,
    `fee est: ${quote.fee} ${quote.feeAsset} (not counted against the limit)`,
    'would send: yes',
    '',
  ].join('\n');
}

/**
 * The documented `send --dry-run --json` object. Field order is part of the
 * output contract (§8.1, rev 3.13).
 *
 * @param {DryRunQuote} quote
 * @returns {DryRunQuote}
 */
export function renderDryRunJson(quote) {
  return quote;
}
