import { clusterLabel } from './format.mjs';

/** @typedef {{ hash: string, cluster: string, network: string, outcome: string }} StatusView */

/**
 * @param {StatusView} view
 * @returns {string}
 */
export function renderStatusHuman(view) {
  return [
    `hash:    ${view.hash}`,
    `cluster: ${view.cluster}`,
    `network: ${view.network} (${clusterLabel(view.cluster, view.network)})`,
    `outcome: ${view.outcome}`,
    '',
  ].join('\n');
}

/**
 * @param {StatusView} view
 * @returns {{ hash: string, cluster: string, network: string, outcome: string }}
 */
export function renderStatusJson(view) {
  return { hash: view.hash, cluster: view.cluster, network: view.network, outcome: view.outcome };
}
