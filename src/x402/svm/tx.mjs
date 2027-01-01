import {
  address,
  appendTransactionMessageInstructions,
  createKeyPairSignerFromPrivateKeyBytes,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  partiallySignTransactionMessageWithSigners,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit';
import { getTransferCheckedInstruction } from '@solana-program/token';
import { randomBytes } from 'node:crypto';
import { InternalError } from '../../shared/errors.mjs';
import { decodeKeyHex } from '../../net/solana/keys.mjs';
import { associatedTokenAddress } from '../../net/solana/tx.mjs';
import { x402Asset } from '../assets.mjs';
import { svmWindow } from '../window.mjs';
import { computeBudget } from './compute.mjs';
import { advertisedLifetime, fetchedLifetime } from './lifetime.mjs';

/**
 * The SPL partial signature (design: x402 §3.2). APM builds a version-0 message
 * that moves USDC from its own associated token account to the seller's, signs the
 * one slot that is theirs, and hands the seller a transaction it will complete and
 * submit. The fee is the seller's: `extra.feePayer` is the fee payer and is not a
 * key APM holds, so its signature slot leaves here zero-filled.
 *
 * @typedef {import('../offer.mjs').Candidate} Candidate
 * @typedef {import('../../net/solana/rpc.mjs').LatestBlockhash} LatestBlockhash
 */

const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
/** Sixteen random bytes as hex: enough to make two payments to one seller two messages. */
const MEMO_BYTES = 16;

/**
 * @param {object} args
 * @param {Candidate} args.candidate
 * @param {string} args.seedHex
 * @param {number} args.now Unix seconds
 * @param {(() => Promise<LatestBlockhash>) | undefined} [args.getBlockhash]
 * @returns {Promise<{ payload: { transaction: string }, validBefore: number }>}
 */
export async function svmPayment({ candidate, seedHex, now, getBlockhash }) {
  const asset = x402Asset(candidate.caip2);
  if (!asset) throw new InternalError('internal', 'internal: this chain has no USDC mint');
  const extra = /** @type {Record<string, unknown>} */ (candidate.accept.extra ?? {});
  const signer = await createKeyPairSignerFromPrivateKeyBytes(decodeKeyHex(seedHex, 'key'));
  const lifetime = advertisedLifetime(extra) ?? await fetchedLifetime(candidate.row.cluster, getBlockhash);
  const transfer = getTransferCheckedInstruction({
    source: await associatedTokenAddress(String(signer.address), asset.asset),
    mint: address(asset.asset),
    destination: await associatedTokenAddress(candidate.payTo, asset.asset),
    authority: signer,
    amount: candidate.units,
    decimals: asset.decimals,
  });
  const message = appendTransactionMessageInstructions(
    [...computeBudget(), transfer, memoInstruction(extra.memo)],
    setTransactionMessageLifetimeUsingBlockhash(
      lifetime,
      setTransactionMessageFeePayer(address(String(extra.feePayer)), createTransactionMessage({ version: 0 })),
    ),
  );
  const partial = await partiallySignTransactionMessageWithSigners(message);
  return {
    payload: { transaction: String(getBase64EncodedWireTransaction(partial)) },
    validBefore: svmWindow(now, candidate.accept.maxTimeoutSeconds),
  };
}

/**
 * The seller's memo, or 32 hex characters of APM's own. The unique bytes are not
 * decoration: a facilitator keys its settlement cache on the message hash, so a
 * fresh memo is what keeps two payments of the same size from colliding as
 * `duplicate_settlement`. An empty one is treated as absent for exactly that reason:
 * it makes no two payments differ, and the reference client falls back too.
 *
 * @param {unknown} memo
 * @returns {import('@solana/kit').Instruction}
 */
function memoInstruction(memo) {
  const data = typeof memo === 'string' && memo !== ''
    ? Buffer.from(memo, 'utf8')
    : Buffer.from(randomBytes(MEMO_BYTES).toString('hex'), 'utf8');
  return { programAddress: address(MEMO_PROGRAM), accounts: [], data };
}
