import { clusterLabel, padAmount } from './format.mjs';

/**
 * @typedef {object} AssetView
 * @property {string} symbol
 * @property {string} balance canonical on-chain balance
 * @property {string} remainingToday canonical remaining maxPerDay
 * @property {string | null} resetsIn
 * @property {boolean} closed
 */

/** @typedef {'solana' | 'base'} Network */
/** @typedef {{ network: Network, assets: AssetView[] }} NetworkView */
/** @typedef {{ cluster: string, networks: NetworkView[], openNotes: string[] }} BalanceView */

/**
 * The §8.1 balance block: the active cluster, then per network and asset the
 * on-chain balance and the remaining daily limit. Ruling R13 pads to two
 * fraction digits; a closed limit prints `0.00 / 0.00 left (closed)` even when
 * the chain balance is nonzero. Unresolved-send notes come last and keep their
 * canonical amount (R14).
 *
 * @param {BalanceView} view
 * @returns {string}
 */
export function renderBalanceHuman(view) {
  /** @type {string[]} */
  const lines = [`cluster: ${view.cluster}`];
  for (const network of view.networks) {
    lines.push(`${network.network} (${clusterLabel(view.cluster, network.network)})`);
    for (const asset of network.assets) lines.push(assetLine(asset));
  }
  lines.push(...view.openNotes);
  return `${lines.join('\n')}\n`;
}

/**
 * The §8.1 JSON shape. `closed` is presentation detail and `openNotes` are
 * human prose, so neither appears here; balances stay canonical (R13).
 *
 * @param {BalanceView} view
 * @returns {{ cluster: string, networks: Array<{ network: string, assets: Array<{ symbol: string, balance: string, remainingToday: string, resetsIn: string | null }> }> }}
 */
export function renderBalanceJson(view) {
  return {
    cluster: view.cluster,
    networks: view.networks.map((network) => ({
      network: network.network,
      assets: network.assets.map((asset) => ({
        symbol: asset.symbol,
        balance: asset.balance,
        remainingToday: asset.remainingToday,
        resetsIn: asset.resetsIn,
      })),
    })),
  };
}

/**
 * @param {AssetView} asset
 * @returns {string}
 */
function assetLine(asset) {
  const balance = asset.closed ? '0.00' : padAmount(asset.balance);
  const remaining = asset.closed ? '0.00' : padAmount(asset.remainingToday);
  const tail = asset.closed ? 'left (closed)' : `left (resets in ${asset.resetsIn})`;
  return `  ${asset.symbol.padEnd(4)} ${balance} / ${remaining} ${tail}`;
}
