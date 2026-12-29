import { appendRow } from '../ledger/append.mjs';
import { deletePending } from '../ledger/pending.mjs';
import { signedRow } from '../ledger/schema.mjs';
import { newUlid } from '../shared/id.mjs';
import { broadcastOutcome, handleBroadcastError } from './send-outcome.mjs';

export { resultFor } from './send-outcome.mjs';

/** @typedef {import('../net/adapter.mjs').Asset} Asset */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./send-result.mjs').Outcome} Outcome */
/** @typedef {import('./send-result.mjs').SendResult} SendResult */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../net/adapter.mjs').SendIntent & { cluster: Cluster, fee: string, feeAsset: Asset }} LogIntent */

/**
 * Sign, append the durable `signed` row, delete the pending file, broadcast,
 * then report the chain outcome (design §11.2 step 9 and §7 invariant 1).
 * Ledger-first: the row with `approvalId` is the only crash-recovery source of
 * whether the money moved; the policy file still supplies the mode label.
 * Called under a caller-held state lock; it never takes one itself.
 *
 * @param {{ home: string, intent: LogIntent, keyHex: string, adapters: Adapters,
 *   now: Date, approvalId?: string, pendingId?: string,
 *   mode?: 'confirm' | 'allowlist' | 'auto' }} input
 * @returns {Promise<SendResult>}
 */
export async function signAndBroadcast({
  home, intent, keyHex, adapters, now, approvalId, pendingId, mode = 'confirm',
}) {
  const adapter = adapters[intent.network];
  const { hash, raw } = await adapter.buildAndSign(intent, keyHex);
  const row = signedRow({
    id: newUlid(now),
    ts: now.toISOString(),
    cluster: intent.cluster,
    network: intent.network,
    asset: intent.asset.symbol,
    amount: intent.amount,
    to: intent.to,
    fee: intent.fee,
    feeAsset: intent.feeAsset.symbol,
    hash,
    raw,
    ...(approvalId === undefined ? {} : { approvalId }),
  });
  appendRow(home, row);
  if (pendingId !== undefined) deletePending(home, pendingId);
  return broadcastSignedRow({
    home, row, adapters, now, requestId: pendingId ?? null, mode, fresh: true,
  });
}

/**
 * Re-broadcast an existing row's exact bytes and report what the chain says.
 * Used by crash replay and by an identical auto send; it never builds a fresh
 * transaction. Only a `fresh` signature may record a definitive rejection, so
 * callers that pass a row read back from disk keep the default replay stance.
 *
 * @param {{ home: string, row: SignedRow, adapters: Adapters, now: Date,
 *   requestId: string | null, mode?: 'confirm' | 'allowlist' | 'auto', fresh?: boolean }} input
 * @returns {Promise<SendResult>}
 */
export async function broadcastSignedRow({
  home, row, adapters, now, requestId, mode = 'confirm', fresh = false,
}) {
  const adapter = adapters[row.network];
  try {
    await adapter.broadcast(row.raw);
  } catch (error) {
    handleBroadcastError({ home, row, now, requestId, mode, error, replay: !fresh });
  }
  return broadcastOutcome({ home, row, adapter, now, requestId, mode });
}
