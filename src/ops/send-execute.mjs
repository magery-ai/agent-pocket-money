import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { openPending, pendingKind } from '../ledger/pending.mjs';
import { resolveLocked } from '../ledger/resolve.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { formatAmount, parseAmount } from '../shared/amount.mjs';
import { ChainError } from '../shared/errors.mjs';
import { intentHash } from '../shared/json.mjs';
import { estimateAndCheck } from './send-assess.mjs';
import {
  clusterMismatch,
  feeJumped,
  hashMismatch,
  modeChanged,
  networkMismatch,
  normalizePending,
  notApproved,
  tooManyOpenRows,
  wrongCommand,
} from './send-errors.mjs';
import { lockedWithCluster } from './send-result.mjs';
import { replayConsumed } from './send-replay.mjs';
import { signAndBroadcast } from './send-sign.mjs';
import { readKeyHex, termsFor } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./send-sign.mjs').SendResult} SendResult */
/** @typedef {import('./send-terms.mjs').Terms} Terms */

/** At most three open rows per network, of either kind (design §7 invariant 11). */
const OPEN_ROW_LIMIT = 3;

/**
 * `send --request <id>`: execute one approved request under the single state
 * lock, in exactly design §11.2 steps 1–10. A `signed` row carrying this
 * `approvalId` means the approval was already consumed: re-broadcast its exact
 * bytes, never build a second transaction. Otherwise re-verify the request,
 * guards, fee and terms before the first signature.
 *
 * @param {{ home: string, id: string, network?: string, adapters: Adapters,
 *   now?: Date, cluster: Cluster }} input
 * @returns {Promise<SendResult & { cluster: Cluster }>}
 */
export async function executeSend({ home, id, network, adapters, now = new Date(), cluster }) {
  return lockedWithCluster(home, cluster, async () => {
    /** @type {SignedRow | undefined} */ let consumed;
    for (const row of readRows(home)) {
      if (row.type === 'signed' && row.approvalId === id) { consumed = row; break; }
    }
    /** @type {import('../ledger/pending.mjs').PendingRequest | undefined} */ let open;
    if (consumed === undefined) {
      open = openPending(home, id, now);
      if (pendingKind(open) === 'x402') throw wrongCommand(id, 'pay');
      if (open.cluster !== cluster) throw clusterMismatch(open.cluster, cluster, id);
    } else if (consumed.cluster !== cluster) {
      throw clusterMismatch(consumed.cluster, cluster, id);
    }
    await resolveLocked(home, adapters, now, cluster);
    const rows = readRows(home);
    if (consumed !== undefined) {
      return replayConsumed({
        home, row: consumed, rows, id, adapters, now, cluster, mode: loadPolicy(home).mode,
      });
    }
    const pending = /** @type {import('../ledger/pending.mjs').PendingRequest} */ (open);
    if (pending.approvedAt === undefined) throw notApproved(id);
    const policy = loadPolicy(home);
    if (policy.mode !== pending.policyMode) throw modeChanged(id);

    const target = normalizePending(id, () => termsFor({
      cluster,
      network: pending.network,
      asset: pending.asset,
      to: pending.to,
      amount: pending.amount,
      adapters,
    }));
    const { feeEstimate, feeUnits } = await estimateAndCheck({
      home, policy, target, now, cluster,
    });
    const pendingFee = normalizePending(
      id,
      () => parseAmount(pending.feeEstimate, feeEstimate.asset.decimals),
    );
    if (feeUnits > pendingFee * 2n) throw feeJumped(id);
    if (intentHash(intentOf(pending)) !== pending.intentHash) throw hashMismatch(id);
    if (network !== undefined && network !== pending.network) throw networkMismatch(id, network);
    const openRows = fold(rows, now, cluster).openRows
      .filter((row) => row.network === pending.network && row.cluster === cluster);
    if (openRows.length >= OPEN_ROW_LIMIT) throw tooManyOpenRows(pending.network, OPEN_ROW_LIMIT);
    await runPreflight(target);

    const keyHex = readKeyHex(home, cluster, pending.network);
    const intent = {
      cluster: pending.cluster,
      network: pending.network,
      asset: target.asset,
      to: target.to,
      amount: target.amount,
      fee: formatAmount(feeUnits, feeEstimate.asset.decimals),
      feeAsset: feeEstimate.asset,
    };
    const sent = await signAndBroadcast({
      home, intent, keyHex, adapters, now, approvalId: id, pendingId: pending.id, mode: policy.mode,
    });
    return { ...sent, cluster };
  });
}

/**
 * @param {import('../ledger/pending.mjs').PendingRequest} pending
 * @returns {{ network: string, asset: string, to: string, amount: string }}
 */
function intentOf(pending) {
  return {
    network: pending.network, asset: pending.asset, to: pending.to, amount: pending.amount,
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
