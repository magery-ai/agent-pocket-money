import { networkLabel } from './format.mjs';

/** @typedef {{ hash: string, network: string, outcome: string }} StatusView */

/**
 * @param {StatusView} view
 * @returns {string}
 */
export function renderStatusHuman(view) {
  return [
    `hash:    ${view.hash}`,
    `network: ${view.network} (${networkLabel(view.network)})`,
    `outcome: ${view.outcome}`,
    '',
  ].join('\n');
}

/**
 * @param {StatusView} view
 * @returns {{ hash: string, network: string, outcome: string }}
 */
export function renderStatusJson(view) {
  return { hash: view.hash, network: view.network, outcome: view.outcome };
}
