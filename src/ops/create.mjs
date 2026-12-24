import { existsSync } from 'node:fs';
import { withLock } from '../ledger/lock.mjs';
import { clusterLabel } from '../net/cluster.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { UsageError } from '../shared/errors.mjs';
import { clusterKeyPath, legacyKeyPath, policyPath } from '../shared/paths.mjs';
import { ensureHome, ensureInitialState } from '../wallet/init.mjs';
import { generateSeedHex, keyExists, writeKeyFile } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {{ solana: string, base: string }} Addresses */
/** @typedef {{ cluster: Cluster, addresses: Addresses, policyPath: string, humanLines: string[] }} CreateResult */

/** @type {Array<'solana' | 'base'>} */
const NETWORKS = ['solana', 'base'];

/**
 * Generate both keys, write them `0600`, and lay down the closed policy and an
 * empty ledger, under the global state lock. Either existing key is a refusal:
 * There is no replace path (§13). A testnet create also refuses a 0.2.x legacy
 * key rather than shadowing or rewriting it. The policy is read first: a
 * differing cluster refuses before any write; mainnet needs `confirmMainnet`,
 * awaited after that check and before the home or lock is touched.
 *
 * @param {{ home: string, adapters: Adapters, cluster: Cluster,
 *   confirmMainnet?: () => Promise<void> }} args
 * @returns {Promise<CreateResult>}
 */
export async function createWallet({ home, adapters, cluster, confirmMainnet }) {
  assertPolicyMatches(home, cluster);
  if (cluster === 'mainnet') {
    if (confirmMainnet === undefined) {
      throw new UsageError(
        'usage',
        'usage: create --cluster mainnet needs a terminal confirmation',
        { reason: 'no-confirm' },
      );
    }
    await confirmMainnet();
  }
  ensureHome(home);
  return withLock(home, () => {
    assertPolicyMatches(home, cluster);
    const solanaPath = clusterKeyPath(home, cluster, 'solana');
    const basePath = clusterKeyPath(home, cluster, 'base');
    if (keyExists(solanaPath)) throw refuses(solanaPath);
    if (keyExists(basePath)) throw refuses(basePath);
    if (cluster === 'testnet') refuseLegacy(home);

    const solanaSeed = generateSeedHex();
    const baseSeed = generateSeedHex();
    const addresses = {
      solana: adapters.solana.addressOf(solanaSeed),
      base: adapters.base.addressOf(baseSeed),
    };

    writeKeyFile(solanaPath, solanaSeed);
    writeKeyFile(basePath, baseSeed);
    ensureInitialState(home, cluster);

    const path = policyPath(home);
    return {
      cluster,
      addresses,
      policyPath: path,
      humanLines: humanLines(cluster, addresses, path),
    };
  });
}

/**
 * Read the policy first and refuse a policy for another cluster before any
 * write. A matching policy is kept byte-for-byte; a missing one proceeds.
 *
 * @param {string} home
 * @param {Cluster} cluster
 * @returns {void}
 */
function assertPolicyMatches(home, cluster) {
  const path = policyPath(home);
  if (!existsSync(path)) return;
  const policy = loadPolicy(home);
  if (policy.cluster === cluster) return;
  throw new UsageError(
    'usage',
    `usage: policy ${path} is cluster ${policy.cluster}, not ${cluster}; set "cluster" in ${path} and re-run`,
    { path, policyCluster: policy.cluster, cluster },
  );
}

/**
 * @param {string} home
 * @returns {void}
 */
function refuseLegacy(home) {
  for (const network of NETWORKS) {
    const path = legacyKeyPath(home, network);
    if (keyExists(path)) throw refuses(path);
  }
}

/**
 * The §8.1 create block. `to set a limit:` labels the chmod ritual for the
 * limits the agent writes when the human names them, not a manual step.
 *
 * @param {Cluster} cluster
 * @param {Addresses} addresses
 * @param {string} path
 * @returns {string[]}
 */
function humanLines(cluster, addresses, path) {
  return [
    `cluster: ${cluster}`,
    `solana (${clusterLabel(cluster, 'solana')}):  ${addresses.solana}`,
    `base   (${clusterLabel(cluster, 'base')}): ${addresses.base}`,
    `policy: ${path}`,
    'mode:   confirm (closed until the limits are set)',
    '',
    'The key files are the only copy; copy them yourself, keeping mode 0600.',
    '',
    'to set a limit:',
    `  chmod 0644 ${path}`,
    '  write the JSON',
    `  chmod 0444 ${path}`,
  ];
}

/** @param {string} path @returns {UsageError} */
function refuses(path) {
  return new UsageError(
    'usage',
    `usage: key file ${path} already exists; create refuses to overwrite`,
    { path },
  );
}
