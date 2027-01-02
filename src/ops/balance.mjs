import { readRows } from '../ledger/append.mjs';
import { fold, spentToday } from '../ledger/fold.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { formatAmount, parseAmount } from '../shared/amount.mjs';
import { resetCountdown } from '../shared/clock.mjs';
import { InternalError, UsageError } from '../shared/errors.mjs';
import { clusterKeyPath, keyPath } from '../shared/paths.mjs';
import { keyExists, readKeyFile } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {import('../policy/load.mjs').AssetLimits} AssetLimits */
/** @typedef {import('../ledger/fold.mjs').TermsRow} TermsRow */
/** @typedef {import('../ledger/fold.mjs').ByAsset} ByAsset */
/** @typedef {{ symbol: string, balance: string, remainingToday: string, resetsIn: string | null, closed: boolean }} AssetView */
/** @typedef {{ network: Network, assets: AssetView[] }} NetworkView */
/** @typedef {{ cluster: Cluster, networks: NetworkView[], openNotes: string[] }} BalanceView */

const NETWORKS = /** @type {Network[]} */ (['solana', 'base']);
const CLOSED_REMAINING = '0.00';

/**
 * Read-only balance view (§8.1, §11.3): per funded network and asset, the
 * canonical on-chain balance and the remaining `maxPerDay`, plus one note per open
 * row — a `signed` send or an `x402` payment — so a reduced limit is explained as
 * far as an open row can explain it. A resolved row is never noted: a settled one is
 * money spent, and an expired `x402` one keeps counting for the day unexplained
 * (design: x402 §11). No lock, no write, no resolution, no signing or broadcasting.
 * Ruling R11: a closed limit is exactly `'0.00'`, `closed: true`, and `resetsIn: null`.
 *
 * @param {{ home: string, adapters: Adapters, now?: Date, cluster: Cluster }} args
 * @returns {Promise<BalanceView>}
 */
export async function showBalance({ home, adapters, now = new Date(), cluster }) {
  const policy = loadPolicy(home);
  const { byAsset, openRows } = fold(readRows(home), now, cluster);

  /** @type {NetworkView[]} */
  const networks = [];
  for (const network of NETWORKS) {
    const path = keyPath(home, cluster, network);
    if (!keyExists(path)) continue;
    const address = adapters[network].addressOf(readKeyFile(path));
    networks.push({ network, assets: await assetViews(network, address, policy, byAsset, adapters, now) });
  }

  if (networks.length === 0) {
    throw new UsageError(
      'usage',
      'usage: no key files for '
        + `${cluster} in ${home}; expected ${clusterKeyPath(home, cluster, 'solana')}`
        + ` or ${clusterKeyPath(home, cluster, 'base')}; run: create or import`,
      { home, cluster },
    );
  }

  return {
    cluster,
    networks,
    openNotes: openRows.filter((row) => row.cluster === cluster).map((row) => noteFor(row, adapters)),
  };
}

/**
 * @param {Network} network
 * @param {string} address
 * @param {import('../policy/load.mjs').Policy} policy
 * @param {ByAsset} byAsset
 * @param {Adapters} adapters
 * @param {Date} now
 * @returns {Promise<AssetView[]>}
 */
async function assetViews(network, address, policy, byAsset, adapters, now) {
  const views = [];
  for (const asset of adapters[network].assets()) {
    const limits = limitsFor(policy, network, asset.symbol);
    const closed = limits.maxPerDay === 0n;
    views.push({
      symbol: asset.symbol,
      balance: await adapters[network].balanceOf(address, asset),
      remainingToday: closed
        ? CLOSED_REMAINING
        : formatAmount(remainingOf(limits.maxPerDay, byAsset, network, asset.symbol), asset.decimals),
      resetsIn: closed ? null : resetCountdown(now),
      closed,
    });
  }
  return views;
}

/**
 * The §8.1 unresolved-payment note, one per open row in fold order. The amount is
 * re-rendered with the adapter's own decimals (never hardcoded). A send gives the
 * hash to ask `status` about; an x402 payment has no hash to ask about, so it gives
 * the instant its window ends — and that instant does not free the amount, which
 * keeps counting against the day (design: x402 §11).
 *
 * @param {TermsRow} row
 * @param {Adapters} adapters
 * @returns {string}
 */
function noteFor(row, adapters) {
  const asset = adapters[row.network].assets().find(({ symbol }) => symbol === row.asset);
  if (asset === undefined) {
    throw new InternalError(
      'internal',
      `error: ledger row asset "${row.asset}" is not served by the ${row.network} adapter`,
      { network: row.network, asset: row.asset },
    );
  }
  const amount = formatAmount(parseAmount(row.amount, asset.decimals), asset.decimals);
  if (row.type === 'x402') {
    return `note: 1 unresolved x402 payment holds ${amount} of today's limit; expires ${row.validBefore}`;
  }
  return `note: 1 unresolved send holds ${amount} of today's limit; run \`status ${row.hash}\``;
}

/**
 * @param {bigint} maxPerDay
 * @param {ByAsset} byAsset
 * @param {Network} network
 * @param {string} symbol
 * @returns {bigint}
 */
function remainingOf(maxPerDay, byAsset, network, symbol) {
  const left = maxPerDay - spentToday(byAsset, network, symbol);
  return left > 0n ? left : 0n;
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
