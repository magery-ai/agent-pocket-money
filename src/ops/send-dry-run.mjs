import { readRows } from '../ledger/append.mjs';
import { fold, knownPayees, spentToday } from '../ledger/fold.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { checkLimits } from '../policy/limits.mjs';
import { policyPath } from '../shared/paths.mjs';
import { estimateAndCheck } from './send-assess.mjs';
import { termsFor } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/**
 * How the next real send with these terms would be approved. `every-payment` asks
 * for a code every time, `new-payee` asks because this payee is not in the ledger
 * yet, `none` signs inside the caps.
 *
 * @typedef {'every-payment' | 'new-payee' | 'none'} Approval
 *
 * @typedef {object} DryRunQuote
 * @property {Cluster} cluster
 * @property {'solana'|'base'} network
 * @property {'SOL'|'ETH'|'USDC'} asset
 * @property {string} to
 * @property {string} amount
 * @property {string} fee
 * @property {'SOL'|'ETH'|'USDC'} feeAsset
 * @property {Approval} approval
 * @property {{ ok: true }} guards
 */

/**
 * `send --dry-run`: validate the terms, run the policy guards, estimate the fee
 * with the real send path, and return a quote. It takes no state lock and
 * writes nothing: no ledger row, no pending file, no key, no broadcast
 * (design rev 3.13).
 *
 * The per-send and daily guards run before any chain read, so a limit denial
 * exits `3`/`4` without calling the network. The funds guard needs the live
 * fee and balances, exactly as a real send does; the same `estimateAndCheck`
 * path keeps the three messages identical.
 *
 * @param {{ home: string, network: string, asset: string, to: string,
 *   amount: string, adapters: Adapters, now?: Date, cluster: Cluster }} input
 * @returns {Promise<DryRunQuote>}
 */
export async function quoteSend({
  home, network, asset, to, amount, adapters, now = new Date(), cluster,
}) {
  const policy = loadPolicy(home);
  const target = termsFor({ cluster, network, asset, to, amount, adapters });
  const rows = readRows(home);
  const { byAsset } = fold(rows, now, cluster);
  checkLimits({
    policy,
    policyPath: policyPath(home),
    network: target.network,
    asset: target.asset.symbol,
    amount: target.units,
    spentToday: spentToday(byAsset, target.network, target.asset.symbol),
  });

  const { feeEstimate } = await estimateAndCheck({ home, policy, target, now, cluster });
  return {
    cluster,
    network: target.network,
    asset: target.asset.symbol,
    to: target.to,
    amount: target.amount,
    fee: feeEstimate.amount,
    feeAsset: feeEstimate.asset.symbol,
    approval: approvalFor(policy.mode, rows, cluster, target),
    guards: { ok: true },
  };
}

/**
 * The approval a real send would ask for, from the policy mode and the ledger
 * only. It reads no key, takes no lock and writes nothing.
 *
 * @param {PolicyMode} mode
 * @param {import('../ledger/schema.mjs').Row[]} rows
 * @param {Cluster} cluster
 * @param {import('./send-terms.mjs').Terms} target
 * @returns {Approval}
 */
function approvalFor(mode, rows, cluster, target) {
  if (mode === 'confirm') return 'every-payment';
  if (mode === 'auto') return 'none';
  return knownPayees(rows, cluster, target.network).has(target.to) ? 'none' : 'new-payee';
}
