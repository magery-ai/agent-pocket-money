import { ChainError } from '../../shared/errors.mjs';
import { normalizeAddress } from '../../net/solana/keys.mjs';
import { readLatestBlockhash } from './blockhash.mjs';

/**
 * How long a signed payment may live (design: x402 §3.2). A Solana transaction is
 * valid for one blockhash, so the lifetime is not a policy APM sets: the seller may
 * advertise the blockhash it will simulate against, and an advertised one is what a
 * facilitator is most likely to accept. When it does not, APM reads its own. The
 * height beside the blockhash only says when to stop waiting for a transaction that
 * is already signed, so an unusable one never throws the seller's hint away.
 *
 * @typedef {import('../../net/solana/rpc.mjs').LatestBlockhash} LatestBlockhash
 * @typedef {import('../../net/cluster.mjs').Cluster} Cluster
 */

/**
 * @param {Record<string, unknown>} extra the seller's `extra`
 * @returns {LatestBlockhash | null}
 */
export function advertisedLifetime(extra) {
  const blockhash = safeBlockhash(extra.recentBlockhash);
  if (blockhash === null) return null;
  return { blockhash, lastValidBlockHeight: blockHeight(extra.lastValidBlockHeight) ?? 0n };
}

/**
 * A blockhash from the chain, or a named failure. The message never quotes the
 * error: an RPC's own words can carry its endpoint, and a token in it.
 *
 * @param {Cluster} cluster
 * @param {(() => Promise<LatestBlockhash>) | undefined} [getBlockhash]
 * @returns {Promise<LatestBlockhash>}
 */
export async function fetchedLifetime(cluster, getBlockhash) {
  /** @type {LatestBlockhash} */
  let latest;
  try {
    latest = await (getBlockhash ?? (() => readLatestBlockhash(cluster)))();
  } catch {
    throw unusable('network: no recent blockhash to give the payment a lifetime');
  }
  const blockhash = safeBlockhash(latest?.blockhash);
  const height = blockHeight(latest?.lastValidBlockHeight);
  if (blockhash === null || height === null) throw unusable('network: the blockhash read was not usable');
  return { blockhash, lastValidBlockHeight: height };
}

/**
 * @param {string} message
 * @returns {ChainError}
 */
function unusable(message) {
  return new ChainError('blockhash-unavailable', message, { reason: 'blockhash-unavailable' });
}

/**
 * @param {unknown} value
 * @returns {import('@solana/kit').Blockhash | null}
 */
function safeBlockhash(value) {
  if (typeof value !== 'string') return null;
  try {
    return /** @type {import('@solana/kit').Blockhash} */ (normalizeAddress(value));
  } catch {
    return null;
  }
}

/**
 * A block height: out of the kit as a bigint, off the wire as a JSON number or, as
 * a seller's hint, a string of digits. Negative is not a height that ever passes.
 *
 * @param {unknown} value
 * @returns {bigint | null}
 */
function blockHeight(value) {
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : null;
  return typeof value === 'string' && /^\d+$/.test(value) ? BigInt(value) : null;
}
