import { clusterLabel } from './format.mjs';

/** @typedef {import('../../ops/export.mjs').ExportView} ExportView */

/**
 * The `export` human block: what left the wallet, where it landed, and how to put it
 * back. The hex is never part of the view, so it cannot be printed from here.
 *
 * @param {ExportView} view
 * @returns {string}
 */
export function renderExportHuman(view) {
  return [
    `exported: ${view.network} (${clusterLabel(view.cluster, view.network)})`,
    `address:  ${view.address}`,
    `key file: ${view.out}`,
    `restore with: import --network ${view.network} --key-file ${view.out}`,
    '',
  ].join('\n');
}

/**
 * The `export --json` shape: a file location and the address it derives, never the
 * key material.
 *
 * @param {ExportView} view
 * @returns {{ cluster: string, network: string, address: string, out: string }}
 */
export function renderExportJson(view) {
  return {
    cluster: view.cluster,
    network: view.network,
    address: view.address,
    out: view.out,
  };
}
