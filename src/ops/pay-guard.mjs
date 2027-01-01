import { readRows } from '../ledger/append.mjs';
import { fold, spentToday } from '../ledger/fold.mjs';
import { checkGuards } from '../policy/guard.mjs';
import { parseAmount } from '../shared/amount.mjs';
import { policyPath } from '../shared/paths.mjs';
import { readAddress } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../policy/load.mjs').Policy} Policy */
/** @typedef {import('./pay-quote.mjs').PayQuote} PayQuote */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */

/**
 * `send`'s money guards over an x402 quote: `send`'s order, with `fee: 0n` and the
 * live USDC and native balances, so a price above `maxPerSend` is `3`, the daily
 * limit `4` and the balance `6` (design: x402 §7). The fee is never a chain call,
 * because APM pays none here, and nothing is asked of the seller: the quote carries
 * the offer that was already probed, and re-probing would change what is being paid
 * for the money terms a human approved.
 *
 * It is a function of the wallet's state, not of the moment it was called, and it is
 * called twice on purpose — once before `confirm` writes an approval, so a price that
 * cannot fit the policy never becomes a request, and once again inside the state lock
 * immediately before the signature. The second read is the one that matters: an
 * approval can sit for an hour, and meanwhile another command can spend the day's
 * limit, the human can lower the policy, or a balance can go. Without it, the promise
 * that `maxPerDay` is a ceiling would be true only as of the time the offer was read.
 *
 * The address is read again rather than taken from the quote, so the balances that are
 * checked are the ones the key on disk will pay from, and not the ones some key held
 * when the offer was probed.
 *
 * @param {{ home: string, policy: Policy, quote: PayQuote, cluster: Cluster,
 *   adapters: Adapters, now: Date }} args
 * @returns {Promise<void>}
 */
export async function guardQuote({ home, policy, quote, cluster, adapters, now }) {
  const network = quote.candidate.row.network;
  const adapter = adapters[network];
  const { native, usdc, candidate } = quote;
  const address = readAddress(home, cluster, network, adapter);
  const nativeBalance = parseAmount(await adapter.balanceOf(address, native), native.decimals);
  const tokenBalance = parseAmount(await adapter.balanceOf(address, usdc), usdc.decimals);
  const { byAsset } = fold(readRows(home), now, cluster);
  checkGuards({
    policy,
    policyPath: policyPath(home),
    network,
    asset: usdc.symbol,
    amount: candidate.units,
    fee: 0n,
    isNative: false,
    nativeBalance,
    tokenBalance,
    spentToday: spentToday(byAsset, network, usdc.symbol),
    address,
  });
}
