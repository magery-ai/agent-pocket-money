import { UsageError } from '../shared/errors.mjs';
import { assertFlagCluster } from './cluster-choice.mjs';

/** @typedef {'solana' | 'base'} Network */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('./flags.mjs').Flags} Flags */
/** @typedef {{ command: string | null, positionals: string[], flags: Flags }} Parsed */

/**
 * @param {string} network
 * @returns {Network}
 */
export function assertNetwork(network) {
  if (network === 'solana' || network === 'base') return network;
  throw new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}

/**
 * A status hash is enough when the ledger records its network and cluster;
 * recorded values win over flags, and a contradicting flag is a usage error.
 *
 * @param {Parsed} parsed
 * @param {{ network: Network, cluster: Cluster } | null | undefined} recorded
 * @returns {{ hash: string, network: Network, cluster: Cluster | undefined }}
 */
export function validateStatusArgs(parsed, recorded) {
  if (parsed.positionals.length !== 1) throw new UsageError(
    'usage', 'usage: status takes exactly one transaction hash', { count: parsed.positionals.length });
  const hash = /** @type {string} */ (parsed.positionals[0]);
  const found = recorded ?? null;
  const given = parsed.flags.network === undefined ? undefined : assertNetwork(parsed.flags.network);
  if (given !== undefined && found !== null && found.network !== given) throw new UsageError(
    'usage', `usage: status ${hash} is recorded on ${found.network}, not ${given}`,
    { hash, recordedNetwork: found.network, network: given });
  const network = found?.network ?? given;
  if (network === undefined) throw new UsageError(
    'usage', 'usage: status needs --network when the hash is not in the ledger', { hash });
  const flagCluster = assertFlagCluster(parsed.flags.cluster);
  if (flagCluster !== undefined && found !== null && found.cluster !== flagCluster) throw new UsageError(
    'usage', `usage: status ${hash} is recorded on cluster ${found.cluster}, not ${flagCluster}`,
    { hash, recordedCluster: found.cluster, cluster: flagCluster });
  return { hash, network, cluster: found?.cluster ?? flagCluster };
}
