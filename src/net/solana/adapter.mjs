import {
  createKeyPairSignerFromPrivateKeyBytes,
  createSolanaRpc,
} from '@solana/kit';
import { UsageError } from '../../shared/errors.mjs';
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
/** @typedef {import('./rpc.mjs').SolanaRpc} SolanaRpc */

/** The default Devnet RPC endpoint (design §10.1). */
export const DEFAULT_RPC_URL = 'https://api.devnet.solana.com';

/** @type {SolanaRpc} */
const defaultRpc = /** @type {any} */ (createSolanaRpc(DEFAULT_RPC_URL));

/**
 * Build an adapter over any object matching the RPC seam. The default uses
 * Devnet; tests inject a hand-written fake so the suite stays offline.
 *
 * @param {{ rpc?: SolanaRpc }} [options]
 * @returns {ChainAdapter}
 */
export function createSolanaAdapter({ rpc = defaultRpc } = {}) {
  return {
    network,
    assets,
    addressOf,
    normalizeAddress,
    balanceOf: (addressText, asset) => balanceOf(rpc, addressText, asset),
    estimateFee: (args) => estimateFee(rpc, args),
    statusOf: (hash) => statusOf(rpc, hash),
    preflight: (to, asset) => preflight(rpc, to, asset),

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
      const instruction = await instructionFor(signer, asset, to, amount);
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
