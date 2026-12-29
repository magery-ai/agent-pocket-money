import { isZero, padAmount, policyCell } from './format.mjs';

/** @typedef {{ maxPerSend: string, maxPerDay: string }} AssetLimitStrings */
/**
 * @typedef {object} PolicyView
 * @property {string} path
 * @property {import('../../net/cluster.mjs').Cluster} cluster
 * @property {boolean} legacyLayout
 * @property {string[]} legacyKeys
 * @property {string} mode
 * @property {Record<string, Record<string, AssetLimitStrings>>} limits
 * @property {Record<string, Record<string, string>>} remainingToday
 * @property {number} [payees] known ledger payees, present in allowlist mode only
 */

/** @type {Array<[string, string[]]>} */
const NETWORKS = [['solana', ['SOL', 'USDC']], ['base', ['ETH', 'USDC']]];

/**
 * The §8.1 policy block: path, cluster, mode, every limit, today's remaining
 * budget, the exact keys, and the chmod ritual for writing limits. A legacy
 * file reads as testnet and says so on one line. A closed asset prints
 * `left 0.00 (closed)` (§6.1).
 *
 * @param {PolicyView} view
 * @returns {string}
 */
export function renderPolicyHuman(view) {
  /** @type {string[]} */
  const lines = [`policy: ${view.path}`, `cluster: ${view.cluster}`, `mode:   ${view.mode}`];
  if (view.legacyLayout) lines.push('policy: legacy layout, read as testnet');
  for (const path of view.legacyKeys) lines.push(`key: legacy path ${path} (${view.cluster})`);
  lines.push('');
  for (const [network, assets] of NETWORKS) {
    lines.push(network);
    for (const symbol of assets) lines.push(assetLine(view, network, symbol));
  }
  if (view.mode === 'allowlist' && view.payees !== undefined) {
    lines.push('', `payees:  ${view.payees} known from the ledger; a new payee asks for a code`);
  }
  lines.push(
    '',
    'to change a limit, write the JSON at:',
    `  ${view.path}`,
    '  keys: solana.SOL.maxPerSend, solana.SOL.maxPerDay,',
    '        solana.USDC.maxPerSend, solana.USDC.maxPerDay,',
    '        base.ETH.maxPerSend, base.ETH.maxPerDay,',
    '        base.USDC.maxPerSend, base.USDC.maxPerDay',
    'to write a limit:',
    `  chmod 0644 ${view.path}`,
    '  write the JSON',
    `  chmod 0444 ${view.path}`,
  );
  return `${lines.join('\n')}\n`;
}

/**
 * The §8.1 JSON shape keeps the canonical limit and remaining strings; no
 * presentation-only `closed` field is added. `payees` joins it only when the view
 * has one, i.e. in `allowlist` mode, so confirm and auto keep their keys.
 *
 * @param {PolicyView} view
 * @returns {{ mode: string, path: string, cluster: string, limits: Record<string, Record<string, AssetLimitStrings>>, remainingToday: Record<string, Record<string, string>>, payees?: number }}
 */
export function renderPolicyJson(view) {
  return {
    mode: view.mode,
    path: view.path,
    cluster: view.cluster,
    limits: view.limits,
    remainingToday: view.remainingToday,
    ...(view.payees === undefined ? {} : { payees: view.payees }),
  };
}

/**
 * @param {PolicyView} view
 * @param {string} network
 * @param {string} symbol
 * @returns {string}
 */
function assetLine(view, network, symbol) {
  const limits = view.limits[network][symbol];
  const left = isZero(limits.maxPerDay)
    ? '0.00 (closed)'
    : padAmount(view.remainingToday[network][symbol]);
  return `  ${symbol.padEnd(4)}  maxPerSend ${policyCell(padAmount(limits.maxPerSend))}`
    + `maxPerDay ${policyCell(padAmount(limits.maxPerDay))}left ${left}`;
}
