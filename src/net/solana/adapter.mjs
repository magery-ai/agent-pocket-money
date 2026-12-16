import {
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
} from '@solana/kit';
import { UsageError } from '../../shared/errors.mjs';
import { DEFAULT_CLUSTER, factsFor } from '../cluster.mjs';
import { addressOf, decodeKeyHex, normalizeAddress } from './keys.mjs';
import { assets, network } from './assets.mjs';
import { checkIntent } from './intent.mjs';
import { chainFailure, broadcastFailure } from './failures.mjs';
import {
  balanceOf,
  estimateFee,
  latestBlockhash,
  preflight,
  statusOf,
} from './reads.mjs';
import { instructionFor, signTransaction, transactionMessage } from './tx.mjs';

/** @typedef {import('../adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../cluster.mjs').Cluster} Cluster */
/** @typedef {import('./rpc.mjs').SolanaRpc} SolanaRpc */

/**
 * Build an adapter over any object matching the RPC seam. The default uses the
 * cluster's RPC endpoint; tests inject a hand-written fake so the suite stays
 * offline.
 *
 * @param {{ cluster?: Cluster, rpc?: SolanaRpc,
 *   createRpc?: (url: string) => SolanaRpc }} [options]
 * @returns {ChainAdapter}
 */
export function createSolanaAdapter({
  cluster = DEFAULT_CLUSTER,
  rpc: injected,
  createRpc = /** @type {(url: string) => SolanaRpc} */ (
    /** @type {unknown} */ (createSolanaRpc)
  ),
} = {}) {
  const facts = factsFor(cluster);
  const created = createRpc(facts.solana.rpcUrl);
  const rpc = injected ?? created;
  const { usdcMint } = facts.solana;

  return {
    network,
    assets,
    addressOf,
    normalizeAddress,
    balanceOf: (addressText, asset) => balanceOf(rpc, addressText, asset, usdcMint),
    estimateFee: (args) => estimateFee(rpc, args),
    statusOf: (hash) => statusOf(rpc, hash),
    preflight: (to, asset) => preflight(rpc, to, asset, usdcMint),

    async buildAndSign(args, keyHex) {
      const { asset, to, amount } = checkIntent(args);
      const keyBytes = decodeKeyHex(keyHex, 'key');
      /** @type {import('@solana/kit').KeyPairSigner} */
      let signer;
      try {
        signer = await createKeyPairSignerFromPrivateKeyBytes(keyBytes);
      } catch {
        throw new UsageError('usage', 'usage: the key could not be used to sign', { label: 'key' });
      }
      const latest = await latestBlockhash(rpc);
      const instruction = await instructionFor(signer, asset, to, amount, usdcMint);
      return signTransaction(transactionMessage({ signer, instruction, latest }));
    },

    async broadcast(raw) {
      try {
        await rpc.sendTransaction(raw, { encoding: 'base64' }).send();
      } catch (error) {
        throw broadcastFailure(error);
      }
    },
  };
}
