import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { resolveLocked } from '../ledger/resolve.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { formatAmount } from '../shared/amount.mjs';
import { ChainError } from '../shared/errors.mjs';
import { estimateAndCheck } from './send-assess.mjs';
import { tooManyOpenRows } from './send-errors.mjs';
import { findOpenMatch } from './send-match.mjs';
import { lockedWithCluster } from './send-result.mjs';
import { broadcastSignedRow, signAndBroadcast } from './send-sign.mjs';
import { readKeyHex, termsFor } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('./send-sign.mjs').SendResult} SendResult */
/** @typedef {import('./send-terms.mjs').Terms} Terms */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */

/** At most three open rows per network, of either kind (design §7 invariant 11). */
const OPEN_ROW_LIMIT = 3;

/**
 * `send` in auto mode (design §11.1, §11.2, §11.3). One lock covers resolve,
 * terms, an identical-open re-broadcast, guards, the open-rows bound, preflight,
 * signing, the durable append and the broadcast. Never creates a pending file.
 *
 * The `mode` is the policy mode that authorized this send, so an `allowlist` send
 * reports `allowlist` and not the `auto` path it is routed through. The guards keep
 * reading the policy file inside the lock; only the label comes from the caller.
 *
 * @param {{ home: string, network: string, asset: string, to: string, amount: string,
 *   adapters: Adapters, now?: Date, cluster: Cluster, mode?: PolicyMode }} args
 * @returns {Promise<SendResult & { cluster: Cluster }>}
 */
export async function autoSend({
  home, network, asset, to, amount, adapters, now = new Date(), cluster, mode = 'auto',
}) {
  return lockedWithCluster(home, cluster, async () => {
    await resolveLocked(home, adapters, now, cluster);
    const target = termsFor({ cluster, network, asset, to, amount, adapters });
    const open = findOpenMatch(readRows(home), matchTarget(target, cluster), now);
    if (open !== null) {
      const sent = await broadcastSignedRow({
        home, row: open, adapters, now, requestId: null, mode,
      });
      return { ...sent, cluster };
    }

    const policy = loadPolicy(home);
    const { feeEstimate, feeUnits } = await estimateAndCheck({
      home, policy, target, now, cluster,
    });
    const openRows = fold(readRows(home), now, cluster).openRows
      .filter((row) => row.network === target.network && row.cluster === cluster);
    if (openRows.length >= OPEN_ROW_LIMIT) {
      throw tooManyOpenRows(target.network, OPEN_ROW_LIMIT);
    }
    await runPreflight(target);

    const keyHex = readKeyHex(home, cluster, target.network);
    const intent = {
      cluster,
      network: target.network,
      asset: target.asset,
      to: target.to,
      amount: target.amount,
      fee: formatAmount(feeUnits, feeEstimate.asset.decimals),
      feeAsset: feeEstimate.asset,
    };
    const sent = await signAndBroadcast({ home, intent, keyHex, adapters, now, mode });
    return { ...sent, cluster };
  });
}

/**
 * @param {Terms} target
 * @param {Cluster} cluster
 * @returns {import('./send-match.mjs').Target}
 */
function matchTarget(target, cluster) {
  return {
    cluster,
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
