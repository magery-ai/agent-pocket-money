import { UsageError } from '../shared/errors.mjs';
import { createBaseAdapter } from './base.mjs';
import { createSolanaAdapter } from './solana.mjs';

/** @typedef {import('./adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('./cluster.mjs').Cluster} Cluster */

/**
 * The real adapters for one cluster, keyed by the network names the CLI
 * accepts. Every call builds fresh adapters from that cluster's facts.
 *
 * @param {unknown} cluster
 * @returns {{ solana: ChainAdapter, base: ChainAdapter }}
 */
export function adaptersFor(cluster) {
  const selected = /** @type {Cluster} */ (cluster);
  return {
    solana: createSolanaAdapter({ cluster: selected }),
    base: createBaseAdapter({ cluster: selected }),
  };
}

/**
 * How long an unresolved broadcast may stay open before it is expired.
 * Solana blockhashes expire in about 90 seconds; a Base nonce never expires.
 *
 * @param {string} network
 * @returns {number | null}
 */
export function expiryMsFor(network) {
  if (network === 'solana') return 90_000;
  if (network === 'base') return null;
  throw new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}
