import { createPublicClient, http } from 'viem';
import { baseSepolia } from 'viem/chains';
import { accountFromKey, addressOf, normalizeAddress } from './keys.mjs';
import { assets, network } from './assets.mjs';
import { checkIntent } from './intent.mjs';
import { balanceOf, estimateFee, preflight, statusOf } from './reads.mjs';
import { paymentCall, signPayment } from './tx.mjs';
import { broadcastFailure } from './failures.mjs';

/** @typedef {import('../adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('./client.mjs').BaseClient} BaseClient */

/** The default Base Sepolia RPC endpoint (design §10.2). */
export const DEFAULT_RPC_URL = 'https://sepolia.base.org';

/** @type {BaseClient} */
const defaultClient = /** @type {BaseClient} */ (
  /** @type {unknown} */ (
    createPublicClient({ chain: baseSepolia, transport: http(DEFAULT_RPC_URL) })
  )
);

/**
 * Build an adapter over any object matching the viem client seam. The default
 * uses Base Sepolia; tests inject a fake so the suite stays offline.
 *
 * @param {{ client?: BaseClient }} [options]
 * @returns {ChainAdapter}
 */
export function createBaseAdapter({ client = defaultClient } = {}) {
  return {
    network,
    assets,
    addressOf,
    normalizeAddress,
    balanceOf: (addressText, asset) => balanceOf(client, addressText, asset),
    estimateFee: (args) => estimateFee(client, args),
    statusOf: (hash) => statusOf(client, hash),
    preflight: (to, asset) => preflight(to, asset),

    async buildAndSign(args, keyHex) {
      const { asset, to, amount } = checkIntent(args);
      const account = accountFromKey(keyHex, 'key');
      return signPayment(client, account, paymentCall(asset, to, amount));
    },

    async broadcast(raw) {
      try {
        await client.sendRawTransaction({ serializedTransaction: raw });
      } catch (error) {
        throw broadcastFailure(error);
      }
    },
  };
}
