import { isCluster } from '../net/cluster.mjs';
import { UsageError } from '../shared/errors.mjs';

/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ cluster: Cluster, legacyLayout: boolean }} ClusterField */

/**
 * Read the required `cluster` field from parsed policy JSON. A 0.2.x file has
 * none; it is testnet in memory, never mainnet, and the file is never rewritten
 * (§2).
 *
 * @param {Record<string, unknown>} data
 * @param {string} path
 * @returns {ClusterField}
 */
export function readClusterField(data, path) {
  if (data.cluster === undefined) return { cluster: 'testnet', legacyLayout: true };
  if (isCluster(data.cluster)) return { cluster: data.cluster, legacyLayout: false };
  throw new UsageError(
    'usage',
    `usage: policy file ${path} field "cluster" must be "testnet" or "mainnet"`,
    { path, field: 'cluster' },
  );
}
