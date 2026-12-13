import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { withLock } from '../ledger/lock.mjs';
import { deletePending, openPending } from '../ledger/pending.mjs';
import { resolveLocked } from '../ledger/resolve.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { formatAmount, parseAmount } from '../shared/amount.mjs';
import { ChainError, Reverted } from '../shared/errors.mjs';
import { intentHash } from '../shared/json.mjs';
import { estimateAndCheck } from './send-assess.mjs';
import {
  feeJumped,
  hashMismatch,
  modeChanged,
  networkMismatch,
  normalizePending,
  notApproved,
  tooManyOpenRows,
  unknownConsumed,
} from './send-errors.mjs';
import { broadcastSignedRow, resultFor, signAndBroadcast } from './send-sign.mjs';
import { readKeyHex, termsFor } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./send-sign.mjs').SendResult} SendResult */
/** @typedef {import('./send-terms.mjs').Terms} Terms */

/** At most three open `signed` rows per network (design §7 invariant 11). */
const OPEN_ROW_LIMIT = 3;

/**
 * `send --request <id>`: execute one approved request under the single state
 * lock, in exactly design §11.2 steps 1–10. A `signed` row carrying this
 * `approvalId` means the approval was already consumed: re-broadcast its exact
 * bytes, never build a second transaction. Otherwise re-verify the request,
 * guards, fee and terms before the first signature.
 *
 * @param {{ home: string, id: string, network?: string, adapters: Adapters,
 *   now?: Date }} input
 * @returns {Promise<SendResult>}
 */
export async function executeSend({ home, id, network, adapters, now = new Date() }) {
  return withLock(home, async () => {
    await resolveLocked(home, adapters, now);
    const rows = readRows(home);
    /** @type {SignedRow | undefined} */
    let consumed;
    for (const row of rows) {
      if (row.type === 'signed' && row.approvalId === id) { consumed = row; break; }
    }
    if (consumed !== undefined) {
      return replayConsumed({ home, row: consumed, rows, id, adapters, now });
    }

    const pending = openPending(home, id, now);
    if (pending.approvedAt === undefined) throw notApproved(id);
    const policy = loadPolicy(home);
    if (policy.mode !== pending.policyMode) throw modeChanged(id);

    const target = normalizePending(id, () => termsFor({
      network: pending.network,
      asset: pending.asset,
      to: pending.to,
      amount: pending.amount,
      adapters,
    }));
    const { feeEstimate, feeUnits } = await estimateAndCheck({ home, policy, target, now });
    const pendingFee = normalizePending(
      id,
      () => parseAmount(pending.feeEstimate, feeEstimate.asset.decimals),
    );
    if (feeUnits > pendingFee * 2n) throw feeJumped(id);
    if (intentHash(intentOf(pending)) !== pending.intentHash) throw hashMismatch(id);
    if (network !== undefined && network !== pending.network) throw networkMismatch(id, network);
    const open = fold(rows, now).openRows.filter((row) => row.network === pending.network);
    if (open.length >= OPEN_ROW_LIMIT) throw tooManyOpenRows(pending.network, OPEN_ROW_LIMIT);
    await runPreflight(target);

    const keyHex = readKeyHex(home, pending.network);
    const intent = {
      network: pending.network,
      asset: target.asset,
      to: target.to,
      amount: target.amount,
      fee: formatAmount(feeUnits, feeEstimate.asset.decimals),
      feeAsset: feeEstimate.asset,
    };
    return signAndBroadcast({
      home, intent, keyHex, adapters, now, approvalId: id, pendingId: pending.id,
    });
  });
}

/**
 * The crash-recovery path (§11.2 step 1). `resolveLocked` has already appended
 * any resolution row the chain now justifies, so the state here is current.
 *
 * @param {{ home: string, row: SignedRow, rows: Row[], id: string,
 *   adapters: Adapters, now: Date }} input
 * @returns {Promise<SendResult>}
 */
async function replayConsumed({ home, row, rows, id, adapters, now }) {
  deletePending(home, id);
  const state = fold(rows, now).stateOf.get(row.id);
  if (state === 'settled') return resultFor(row, id, 'settled');
  if (state === 'failed') {
    throw new Reverted(
      'reverted',
      `reverted: transaction ${row.hash} failed on chain`,
      { hash: row.hash, result: resultFor(row, id, 'failed') },
    );
  }
  if (state !== 'open') throw unknownConsumed(row, id);
  return broadcastSignedRow({ home, row, adapters, now, requestId: id });
}

/**
 * @param {import('../ledger/pending.mjs').PendingRequest} pending
 * @returns {{ network: string, asset: string, to: string, amount: string }}
 */
function intentOf(pending) {
  return {
    network: pending.network,
    asset: pending.asset,
    to: pending.to,
    amount: pending.amount,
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
