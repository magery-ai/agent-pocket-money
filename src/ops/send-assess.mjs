import { readRows } from '../ledger/append.mjs';
import { fold, spentToday } from '../ledger/fold.mjs';
import { checkGuards } from '../policy/guard.mjs';
import { parseAmount } from '../shared/amount.mjs';
import { policyPath } from '../shared/paths.mjs';
import { readAddress } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').FeeEstimate} FeeEstimate */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../policy/load.mjs').Policy} Policy */
/** @typedef {import('./send-terms.mjs').Terms} Terms */

/**
 * Estimate the fee once, read the sender and the two balances, and run the
 * three money guards in their fixed order (design §11.1). Shared by the request
 * and execution paths so both answer a denial identically.
 *
 * @param {{ home: string, policy: Policy, target: Terms, now: Date, cluster: Cluster }} input
 * @returns {Promise<{ feeEstimate: FeeEstimate, feeUnits: bigint }>}
 */
export async function estimateAndCheck({ home, policy, target, now, cluster }) {
  const feeEstimate = await target.adapter.estimateFee({
    network: target.network, asset: target.asset, to: target.to, amount: target.amount,
  });
  const fee = parseAmount(feeEstimate.amount, feeEstimate.asset.decimals);
  const address = readAddress(home, cluster, target.network, target.adapter);
  const nativeBalance = parseAmount(
    await target.adapter.balanceOf(address, feeEstimate.asset),
    feeEstimate.asset.decimals,
  );
  const isNative = target.asset.symbol === feeEstimate.asset.symbol;
  const tokenBalance = isNative
    ? nativeBalance
    : parseAmount(
      await target.adapter.balanceOf(address, target.asset),
      target.asset.decimals,
    );
  const { byAsset } = fold(readRows(home), now, cluster);
  checkGuards({
    policy,
    policyPath: policyPath(home),
    network: target.network,
    asset: target.asset.symbol,
    amount: target.units,
    fee,
    isNative,
    nativeBalance,
    tokenBalance,
    spentToday: spentToday(byAsset, target.network, target.asset.symbol),
    address,
  });
  return { feeEstimate, feeUnits: fee };
}
