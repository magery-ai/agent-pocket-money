import { UsageError } from '../shared/errors.mjs';
import { clusterKeyPath, keyPath } from '../shared/paths.mjs';
import { readKeyFile } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {{ cluster: Cluster, network: Network, address: string, keyPath: string, legacy: boolean }} ReceiveResult */

/**
 * Derive one network's receiving address from its stored key. Read-only: no
 * lock, no write, no network call (§8.1). A missing key is a `UsageError` that
 * names the network and path but never the key material. `legacy` says the
 * address came from the 0.2.x `keys/<network>.key` layout.
 *
 * @param {{ home: string, network: string, adapters: Adapters, cluster: Cluster }} args
 * @returns {ReceiveResult}
 */
export function showReceive({ home, network, adapters, cluster }) {
  if (!isNetwork(network)) throw unknownNetwork(network);
  const path = keyPath(home, cluster, network);
  const address = adapters[network].addressOf(readStoredKey(network, path));
  return {
    cluster,
    network,
    address,
    keyPath: path,
    legacy: path !== clusterKeyPath(home, cluster, network),
  };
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
