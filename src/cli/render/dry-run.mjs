import { clusterLabel } from './format.mjs';

/** @typedef {import('../../ops/send-dry-run.mjs').DryRunQuote} DryRunQuote */

/**
 * The dry-run quote block: the active cluster, then the same terms labels a
 * confirm send prints, with the fee estimate and an explicit verdict. Nothing
 * is signed, so there is no request id, hash or expiry.
 *
 * @param {DryRunQuote} quote
 * @returns {string}
 */
export function renderDryRunHuman(quote) {
  return [
    `cluster: ${quote.cluster}`,
    `network: ${quote.network} (${clusterLabel(quote.cluster, quote.network)})`,
    `asset:   ${quote.asset}`,
    `to:      ${quote.to}`,
    `amount:  ${quote.amount}`,
    `fee est: ${quote.fee} ${quote.feeAsset} (not counted against the limit)`,
    approvalLine(quote.approval),
    'would send: yes',
    '',
  ].join('\n');
}

/**
 * One line answering "would this ask a human?". It names the reason rather than
 * the mode, because two modes share the answer `none`.
 *
 * @param {import('../../ops/send-dry-run.mjs').Approval} approval
 * @returns {string}
 */
function approvalLine(approval) {
  if (approval === 'none') return 'approval: would sign inside the caps';
  const reason = approval === 'every-payment' ? 'every payment' : 'new payee';
  return `approval: would ask for approval (${reason})`;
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
