import { clusterLabel, padAmount } from './format.mjs';

/** @typedef {import('./pay.mjs').PayView} PayView */

/**
 * The one path with no row yet: the terms, the window a human has, and the command that spends
 * the consent. Same block `send` prints, with the endpoint the approval was given for.
 *
 * @param {PayView} view
 * @returns {string}
 */
export function requestBlock(view) {
  const first = view.status === 'new' ? 'approval required' : 'existing request reused';
  return [
    first,
    `cluster: ${view.cluster}`,
    `request: ${view.requestId}`,
    `network: ${view.network} (${clusterLabel(view.cluster, view.network)})`,
    `pay:     ${view.method} ${view.url}`,
    `asset:   ${view.asset}`,
    `to:      ${view.to}`,
    `amount:  ${padAmount(view.amount)}`,
    `fee est: ${view.fee} ${view.feeAsset} (not counted against the limit)`,
    `expires: ${view.expiresAt} (15 minutes)`,
    'nothing was signed.',
    '',
    `code:    ${view.code}`,
    'ask the human to reply with that code, then run:',
    `  agent-pocket-money approve ${view.requestId} --code ${view.code}`,
    '',
  ].join('\n');
}

/**
 * An unresolved payment. The row is the handle, so this names the window and the command that
 * shows it; it never claims the money moved, and it prints no body.
 *
 * @param {PayView} view
 * @returns {string}
 */
export function openBlock(view) {
  return [
    view.outcome === 'failed' ? 'not settled' : 'unresolved',
    `cluster: ${view.cluster}`,
    `network: ${view.network} (${clusterLabel(view.cluster, view.network)})`,
    `url:     ${view.url}`,
    `asset:   ${view.asset}`,
    `to:      ${view.to}`,
    `amount:  ${padAmount(view.amount)}`,
    `http:    ${view.httpStatus ?? 'no answer'}`,
    `valid:   until ${view.validBefore}`,
    view.outcome === 'failed'
      ? 'the seller refused to settle; the authorization was not spent.'
      : 'the row stays open; run: agent-pocket-money history --unresolved',
    '',
  ].join('\n');
}
