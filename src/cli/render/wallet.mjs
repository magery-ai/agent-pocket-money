import { clusterLabel } from './format.mjs';

/** @typedef {'solana' | 'base'} Network */
/** @typedef {{ humanLines: string[] }} CreateView */
/** @typedef {{ cluster: string, network: Network, address: string, keyPath: string }} ImportView */
/** @typedef {{ cluster: string, network: Network, address: string, keyPath: string, legacy: boolean }} ReceiveView */

/**
 * `createWallet` already owns the §8.1 block; the renderer prints it one line
 * per entry, including the `for the human:` chmod ritual (§6.1).
 *
 * @param {CreateView} result
 * @returns {string}
 */
export function renderCreateHuman(result) {
  return `${result.humanLines.join('\n')}\n`;
}

/**
 * @param {ImportView} result
 * @returns {string}
 */
export function renderImportHuman(result) {
  return [
    `cluster: ${result.cluster}`,
    `imported: ${result.network} (${clusterLabel(result.cluster, result.network)})`,
    `address:  ${result.address}`,
    `key file: ${result.keyPath}`,
    '',
  ].join('\n');
}

/**
 * @param {ReceiveView} result
 * @returns {string}
 */
export function renderReceiveHuman(result) {
  const lines = [
    `${result.network} (${clusterLabel(result.cluster, result.network)}): ${result.address}`,
  ];
  if (result.legacy) lines.push(`key: legacy path ${result.keyPath} (${result.cluster})`);
  return `${lines.join('\n')}\n`;
}
