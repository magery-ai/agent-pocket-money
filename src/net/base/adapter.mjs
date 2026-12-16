import { createPublicClient, http } from 'viem';
import { DEFAULT_CLUSTER, factsFor } from '../cluster.mjs';
import { accountFromKey, addressOf, normalizeAddress } from './keys.mjs';
import { assets, network } from './assets.mjs';
import { checkIntent } from './intent.mjs';
import { balanceOf, estimateFee, preflight, statusOf } from './reads.mjs';
import { paymentCall, signPayment } from './tx.mjs';
import { broadcastFailure } from './failures.mjs';

/** @typedef {import('../adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../cluster.mjs').Cluster} Cluster */
/** @typedef {import('./client.mjs').BaseClient} BaseClient */

/**
 * @param {string} url
 * @param {import('viem').Chain} chain
 * @returns {BaseClient}
 */
function defaultCreateClient(url, chain) {
  return /** @type {BaseClient} */ (
    /** @type {unknown} */ (createPublicClient({ chain, transport: http(url) }))
  );
}

/**
 * Build an adapter over any object matching the viem client seam. The default
 * uses the cluster's RPC endpoint; tests inject a fake so the suite stays
 * offline.
 *
 * @param {{ cluster?: Cluster, client?: BaseClient,
 *   createClient?: (url: string, chain: import('viem').Chain) => BaseClient }} [options]
 * @returns {ChainAdapter}
 */
export function createBaseAdapter({
  cluster = DEFAULT_CLUSTER,
  client: injected,
  createClient = defaultCreateClient,
} = {}) {
  const facts = factsFor(cluster);
  const client = injected ?? createClient(facts.base.rpcUrl, facts.base.chain);
  const { usdcAddress, chainId } = facts.base;

  return {
    network,
    assets,
    addressOf,
    normalizeAddress,
    balanceOf: (addressText, asset) => balanceOf(client, addressText, asset, usdcAddress),
    estimateFee: (args) => estimateFee(client, args, usdcAddress),
    statusOf: (hash) => statusOf(client, hash),
    preflight: (to, asset) => preflight(to, asset),

    async buildAndSign(args, keyHex) {
      const { asset, to, amount } = checkIntent(args);
      const account = accountFromKey(keyHex, 'key');
      return signPayment(
        client,
        account,
        paymentCall(asset, to, amount, usdcAddress),
        chainId,
      );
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
