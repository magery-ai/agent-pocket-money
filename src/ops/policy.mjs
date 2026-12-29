import { readRows } from '../ledger/append.mjs';
import { fold, knownPayees, spentToday } from '../ledger/fold.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { formatAmount } from '../shared/amount.mjs';
import { clusterKeyPath, keyPath, policyPath } from '../shared/paths.mjs';
import { keyExists } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {import('../policy/load.mjs').AssetLimits} AssetLimits */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */
/** @typedef {{ maxPerSend: string, maxPerDay: string }} AssetLimitStrings */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ path: string, cluster: Cluster, legacyLayout: boolean, legacyKeys: string[], mode: PolicyMode, payees?: number, limits: Record<Network, Record<string, AssetLimitStrings>>, remainingToday: Record<Network, Record<string, string>> }} PolicyView */

const NETWORKS = /** @type {Network[]} */ (['solana', 'base']);

/**
 * Read-only policy view: no lock, no write, no resolution, no network. Limits
 * and today's remaining budget are canonical decimal strings, formatted with
 * the adapter's own asset decimals.
 *
 * @param {{ home: string, adapters: Adapters, now?: Date, cluster: Cluster }} args
 * @returns {PolicyView}
 */
export function showPolicy({ home, adapters, now = new Date(), cluster }) {
  const policy = loadPolicy(home);
  const rows = readRows(home);
  const { byAsset } = fold(rows, now, cluster);

  /** @type {Record<Network, Record<string, AssetLimitStrings>>} */
  const limits = { solana: {}, base: {} };
  /** @type {Record<Network, Record<string, string>>} */
  const remainingToday = { solana: {}, base: {} };

  for (const network of NETWORKS) {
    const adapter = adapters[network];
    for (const asset of adapter.assets()) {
      const assetLimits = limitsFor(policy, network, asset.symbol);
      const remaining = assetLimits.maxPerDay - spentToday(byAsset, network, asset.symbol);
      limits[network][asset.symbol] = {
        maxPerSend: formatAmount(assetLimits.maxPerSend, asset.decimals),
        maxPerDay: formatAmount(assetLimits.maxPerDay, asset.decimals),
      };
      remainingToday[network][asset.symbol] = formatAmount(
        remaining > 0n ? remaining : 0n,
        asset.decimals,
      );
    }
  }

  return {
    path: policyPath(home),
    cluster,
    legacyLayout: policy.legacyLayout,
    legacyKeys: legacyKeys(home, cluster),
    mode: policy.mode,
    limits,
    remainingToday,
    ...(policy.mode === 'allowlist'
      ? { payees: knownPayees(rows, cluster, 'solana').size + knownPayees(rows, cluster, 'base').size }
      : {}),
  };
}

/**
 * Testnet legacy keys the active cluster would read: a path that exists and is
 * not the active cluster's own path. Mainnet never has one.
 *
 * @param {string} home
 * @param {Cluster} cluster
 * @returns {string[]}
 */
function legacyKeys(home, cluster) {
  const keys = [];
  for (const network of NETWORKS) {
    const path = keyPath(home, cluster, network);
    if (path !== clusterKeyPath(home, cluster, network) && keyExists(path)) keys.push(path);
  }
  return keys;
}

/**
 * The policy loader promises all four assets; indexing through a record keeps
 * the per-network asset union out of TypeScript's way.
 *
 * @param {import('../policy/load.mjs').Policy} policy
 * @param {Network} network
 * @param {string} symbol
 * @returns {AssetLimits}
 */
function limitsFor(policy, network, symbol) {
  const assets = /** @type {Record<string, AssetLimits>} */ (
    /** @type {unknown} */ (policy[network])
  );
  return assets[symbol];
}
