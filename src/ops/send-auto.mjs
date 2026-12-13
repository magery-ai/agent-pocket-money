import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { withLock } from '../ledger/lock.mjs';
import { resolveLocked } from '../ledger/resolve.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { formatAmount } from '../shared/amount.mjs';
import { ChainError } from '../shared/errors.mjs';
import { estimateAndCheck } from './send-assess.mjs';
import { tooManyOpenRows } from './send-errors.mjs';
import { findOpenMatch } from './send-match.mjs';
import { broadcastSignedRow, signAndBroadcast } from './send-sign.mjs';
import { readKeyHex, termsFor } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('./send-sign.mjs').SendResult} SendResult */
/** @typedef {import('./send-terms.mjs').Terms} Terms */

/** At most three open `signed` rows per network (design §7 invariant 11). */
const OPEN_ROW_LIMIT = 3;

/**
 * `send` in auto mode (design §11.1, §11.2, §11.3). One lock covers resolve,
 * terms, an identical-open re-broadcast, guards, the open-rows bound, preflight,
 * signing, the durable append and the broadcast. Never creates a pending file.
 *
 * @param {{ home: string, network: string, asset: string, to: string, amount: string,
 *   adapters: Adapters, now?: Date }} args
 * @returns {Promise<SendResult>}
 */
export async function autoSend({
  home, network, asset, to, amount, adapters, now = new Date(),
}) {
  return withLock(home, async () => {
    await resolveLocked(home, adapters, now);
    const target = termsFor({ network, asset, to, amount, adapters });
    const open = findOpenMatch(readRows(home), matchTarget(target), now);
    if (open !== null) {
      return broadcastSignedRow({
        home, row: open, adapters, now, requestId: null, mode: 'auto',
      });
    }

    const policy = loadPolicy(home);
    const { feeEstimate, feeUnits } = await estimateAndCheck({ home, policy, target, now });
    const openRows = fold(readRows(home), now).openRows
      .filter((row) => row.network === target.network);
    if (openRows.length >= OPEN_ROW_LIMIT) {
      throw tooManyOpenRows(target.network, OPEN_ROW_LIMIT);
    }
    await runPreflight(target);

    const keyHex = readKeyHex(home, target.network);
    const intent = {
      network: target.network,
      asset: target.asset,
      to: target.to,
      amount: target.amount,
      fee: formatAmount(feeUnits, feeEstimate.asset.decimals),
      feeAsset: feeEstimate.asset,
    };
    return signAndBroadcast({ home, intent, keyHex, adapters, now, mode: 'auto' });
  });
}

/**
 * @param {Terms} target
 * @returns {{ network: string, asset: string, to: string, units: bigint, decimals: number }}
 */
function matchTarget(target) {
  return {
    network: target.network,
    asset: target.asset.symbol,
    to: target.to,
    units: target.units,
    decimals: target.asset.decimals,
  };
}

/**
 * @param {Terms} target
 * @returns {Promise<void>}
 */
async function runPreflight(target) {
  try {
    await target.adapter.preflight(target.to, target.asset);
  } catch (error) {
    if (error instanceof ChainError) throw error;
    throw new ChainError(
      'chain-error',
      `chain-error: preflight for ${target.to} failed`,
      { network: target.network },
    );
  }
}
