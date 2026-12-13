import { networkLabel } from './format.mjs';

/**
 * @typedef {object} CancelView
 * @property {string} id
 * @property {boolean} cancelled
 * @property {string} network
 * @property {string} asset
 * @property {string} amount
 */

/**
 * @param {CancelView} result
 * @returns {string}
 */
export function renderCancelHuman(result) {
  return [
    `request: ${result.id}`,
    `network: ${result.network} (${networkLabel(result.network)})`,
    `asset:   ${result.asset}`,
    `amount:  ${result.amount}`,
    'cancelled; nothing was signed',
    '',
  ].join('\n');
}

/**
 * @param {CancelView} result
 * @returns {CancelView}
 */
export function renderCancelJson(result) {
  return {
    id: result.id,
    cancelled: result.cancelled,
    network: result.network,
    asset: result.asset,
    amount: result.amount,
  };
}
