import { networkLabel } from './format.mjs';

/** @typedef {{ humanLines: string[] }} CreateView */
/** @typedef {{ network: string, address: string, keyPath: string }} ImportView */
/** @typedef {{ network: string, address: string }} ReceiveView */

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
    `imported: ${result.network} (${networkLabel(result.network)})`,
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
  return `${result.network} (${networkLabel(result.network)}): ${result.address}\n`;
}
