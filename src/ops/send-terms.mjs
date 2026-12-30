import { formatAmount, parseAmount } from '../shared/amount.mjs';
import { UsageError } from '../shared/errors.mjs';
import { keyPath } from '../shared/paths.mjs';
import { readKeyFile } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/adapter.mjs').Asset} Asset */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {'solana' | 'base'} Network */
/**
 * @typedef {object} Terms
 * @property {Network} network
 * @property {ChainAdapter} adapter
 * @property {Asset} asset
 * @property {string} to
 * @property {string} amount canonical decimal string
 * @property {bigint} units integer base units
 */

/**
 * Validate the network and asset, then canonicalize the recipient and amount
 * exactly as the pending file stores them. Unknown network, unknown asset and
 * an invalid address or amount are usage errors before any file or key is
 * touched (§11.2, §6.3).
 *
 * @param {{ cluster: Cluster, network: string, asset: string, to: string,
 *   amount: string, adapters: Adapters }} input
 * @returns {Terms}
 */
export function termsFor({ network, asset, to, amount, adapters }) {
  const adapter = adapterFor(network, adapters);
  const selected = assetFor(adapter, network, asset);
  const units = parseAmount(amount, selected.decimals);
  return {
    network: adapter.network,
    adapter,
    asset: selected,
    to: adapter.normalizeAddress(to),
    amount: formatAmount(units, selected.decimals),
    units,
  };
}

/**
 * Derive the sending address from the stored key. A missing key is a usage
 * error naming the network and path, never the key material (§8.1).
 *
 * @param {string} home
 * @param {Cluster} cluster
 * @param {string} network
 * @param {ChainAdapter} adapter
 * @returns {string}
 */
export function readAddress(home, cluster, network, adapter) {
  return adapter.addressOf(readKeyHex(home, cluster, network));
}

/**
 * Read the stored key material. A missing file is a usage error naming the
 * network and path; permission errors keep their own message. The key itself is
 * never included in an error.
 *
 * @param {string} home
 * @param {Cluster} cluster
 * @param {string} network
 * @returns {string}
 */
export function readKeyHex(home, cluster, network) {
  const path = keyPath(home, cluster, /** @type {Network} */ (network));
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

/**
 * The adapter for a `--network` value, or a usage error naming the accepted ones.
 *
 * @param {string} network
 * @param {Adapters} adapters
 * @returns {ChainAdapter}
 */
export function adapterFor(network, adapters) {
  if (network === 'solana' || network === 'base') return adapters[network];
  throw new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}

/**
 * @param {ChainAdapter} adapter
 * @param {string} network
 * @param {string} symbol
 * @returns {Asset}
 */
function assetFor(adapter, network, symbol) {
  const found = adapter.assets().find((item) => item.symbol === symbol);
  if (found === undefined) {
    throw new UsageError(
      'usage',
      `usage: unknown asset "${symbol}" for network ${network}`,
      { network, asset: symbol },
    );
  }
  return found;
}
