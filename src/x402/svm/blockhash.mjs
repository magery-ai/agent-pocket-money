import { createSolanaRpc } from '@solana/kit';
import { latestBlockhash } from '../../net/solana/reads.mjs';
import { factsFor } from '../../net/cluster.mjs';

/**
 * A blockhash to give a signed payment a lifetime (design: x402 §3.2). The URL
 * comes from `src/net/cluster.mjs`, as every endpoint does; this module only turns
 * a cluster into a read.
 *
 * @typedef {import('../../net/solana/rpc.mjs').LatestBlockhash} LatestBlockhash
 * @typedef {import('../../net/solana/rpc.mjs').SolanaRpc} SolanaRpc
 * @typedef {import('../../net/cluster.mjs').Cluster} Cluster
 */

/**
 * @param {Cluster} cluster
 * @returns {Promise<LatestBlockhash>}
 */
export async function readLatestBlockhash(cluster) {
  const create = /** @type {(url: string) => SolanaRpc} */ (
    /** @type {unknown} */ (createSolanaRpc)
  );
  return latestBlockhash(create(factsFor(cluster).solana.rpcUrl));
}
