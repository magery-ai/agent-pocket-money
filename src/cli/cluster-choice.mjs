import { existsSync } from 'node:fs';
import { DEFAULT_CLUSTER, isCluster } from '../net/cluster.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { UsageError } from '../shared/errors.mjs';
import { policyPath } from '../shared/paths.mjs';

/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */

/**
 * A `--cluster` value is a Cluster or a usage error. `undefined` means the flag
 * was not given and the policy decides (Task 7 passes `flags.cluster`).
 *
 * @param {unknown} value
 * @returns {Cluster | undefined}
 */
export function assertFlagCluster(value) {
  if (value === undefined) return undefined;
  if (isCluster(value)) return value;
  throw new UsageError(
    'usage',
    `usage: unknown cluster "${value}"; expected testnet or mainnet`,
    { cluster: value },
  );
}

/**
 * The cluster one command runs for: the requested flag, else the policy's own
 * cluster. A flag can only downgrade, so `--cluster mainnet` is a usage error
 * unless the human-edited policy already says mainnet.
 *
 * @param {{ home: string, requested?: unknown }} args
 * @returns {Cluster}
 */
export function activeCluster({ home, requested }) {
  const policy = loadPolicy(home);
  return choose(home, policy.cluster, requested);
}

/**
 * Like `activeCluster`, but a missing policy file reads as testnet, the same
 * way a legacy policy reads as testnet. Mainnet is never a default.
 *
 * @param {{ home: string, requested?: unknown }} args
 * @returns {Cluster}
 */
export function activeClusterOrDefault({ home, requested }) {
  const path = policyPath(home);
  if (!existsSync(path)) {
    if (assertFlagCluster(requested) === 'mainnet') throw mainnetNeedsPolicy(path);
    return DEFAULT_CLUSTER;
  }
  return activeCluster({ home, requested });
}

/**
 * @param {string} home
 * @param {Cluster} policyCluster
 * @param {unknown} requested
 * @returns {Cluster}
 */
function choose(home, policyCluster, requested) {
  const flag = assertFlagCluster(requested);
  if (flag === undefined || flag === policyCluster) return flag ?? policyCluster;
  if (flag === 'mainnet') throw mainnetNeedsPolicy(policyPath(home));
  return flag;
}

/** @param {string} path @returns {UsageError} */
function mainnetNeedsPolicy(path) {
  return new UsageError(
    'usage',
    `usage: --cluster mainnet needs a mainnet policy; the cluster is set in ${path}`,
    { path },
  );
}
