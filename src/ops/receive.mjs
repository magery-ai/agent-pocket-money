import { UsageError } from '../shared/errors.mjs';
import { baseKeyPath, solanaKeyPath } from '../shared/paths.mjs';
import { readKeyFile } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {{ network: Network, address: string }} ReceiveResult */

/**
 * Derive one network's receiving address from its stored key. Read-only: no
 * lock, no write, no network call (§8.1). A missing key is a `UsageError` that
 * names the network and path but never the key material.
 *
 * @param {{ home: string, network: string, adapters: Adapters }} args
 * @returns {ReceiveResult}
 */
export function showReceive({ home, network, adapters }) {
  if (!isNetwork(network)) throw unknownNetwork(network);
  const path = network === 'solana' ? solanaKeyPath(home) : baseKeyPath(home);
  return { network, address: adapters[network].addressOf(readStoredKey(network, path)) };
}

/**
 * @param {Network} network
 * @param {string} path
 * @returns {string}
 */
function readStoredKey(network, path) {
  try {
    return readKeyFile(path);
  } catch (error) {
    if (error instanceof UsageError) throw error;
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      throw new UsageError(
        'usage',
        `usage: ${network} key file ${path} does not exist; run: create or import`,
        { network, path },
      );
    }
    throw error;
  }
}

/** @param {string} network @returns {network is Network} */
function isNetwork(network) {
  return network === 'solana' || network === 'base';
}

/** @param {string} network @returns {UsageError} */
function unknownNetwork(network) {
  return new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}
