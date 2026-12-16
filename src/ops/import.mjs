import { existsSync } from 'node:fs';
import { withLock } from '../ledger/lock.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { UsageError } from '../shared/errors.mjs';
import { clusterKeyPath, legacyKeyPath, policyPath } from '../shared/paths.mjs';
import { ensureHome, ensureInitialState } from '../wallet/init.mjs';
import { keyExists, readKeyFile, writeKeyFile } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {{ cluster: Cluster, network: Network, address: string, keyPath: string }} ImportResult */

const KEY_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Import one existing key file, normalizing it to 64 lowercase hex characters.
 * It refuses only when that network's key exists, never touches the other
 * network's key, and creates policy/ledger only when absent (§13, R10). A
 * testnet import also refuses a 0.2.x legacy key; a mainnet import refuses
 * before any write unless the policy already names mainnet.
 *
 * @param {{ home: string, network: string, keyFile: string, adapters: Adapters,
 *   cluster: Cluster }} args
 * @returns {Promise<ImportResult>}
 */
export async function importKey({ home, network, keyFile, adapters, cluster }) {
  if (!isNetwork(network)) throw unknownNetwork(network);
  if (cluster === 'mainnet') assertMainnetPolicy(home);
  ensureHome(home);
  return withLock(home, () => {
    if (cluster === 'mainnet') assertMainnetPolicy(home);
    const path = clusterKeyPath(home, cluster, network);
    if (keyExists(path)) throw refuses(path);
    if (cluster === 'testnet') refuseLegacy(home, network);

    const hex = normalizeKey(readImportKey(keyFile), keyFile);
    const address = adapters[network].addressOf(hex);
    writeKeyFile(path, hex);
    ensureInitialState(home, cluster);
    return { cluster, network, address, keyPath: path };
  });
}

/**
 * Mainnet import requires an existing mainnet policy: no policy file means no
 * write, and a testnet or legacy policy never authorizes mainnet.
 *
 * @param {string} home
 * @returns {void}
 */
function assertMainnetPolicy(home) {
  const path = policyPath(home);
  if (!existsSync(path) || loadPolicy(home).cluster !== 'mainnet') throw needsPolicy(home);
}

/**
 * @param {string} home
 * @param {Network} network
 * @returns {void}
 */
function refuseLegacy(home, network) {
  const path = legacyKeyPath(home, network);
  if (keyExists(path)) throw refuses(path);
}

/** @param {string} home @returns {UsageError} */
function needsPolicy(home) {
  const path = policyPath(home);
  return new UsageError(
    'usage',
    `usage: import --cluster mainnet needs a mainnet policy; the cluster is set in ${path}`,
    { path },
  );
}

/**
 * Read the source file, turning only a missing file into a usage error; a bad
 * mode or a non-hex body is diagnosed by the caller without echoing the key.
 *
 * @param {string} path
 * @returns {string}
 */
function readImportKey(path) {
  try {
    return readKeyFile(path);
  } catch (error) {
    if (error instanceof UsageError) throw error;
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
      throw new UsageError('usage', `usage: key file ${path} does not exist`, { path });
    }
    throw error;
  }
}

/**
 * Trim, drop one optional `0x` prefix, require exactly 64 hex characters, and
 * lowercase. Errors name the path and never the key material.
 *
 * @param {string} raw
 * @param {string} path
 * @returns {string}
 */
function normalizeKey(raw, path) {
  const trimmed = raw.trim();
  const body = trimmed.startsWith('0x') ? trimmed.slice(2) : trimmed;
  const hex = body.toLowerCase();
  if (!KEY_PATTERN.test(hex)) {
    throw new UsageError(
      'usage',
      `usage: key file ${path} must contain exactly 64 hex characters with an optional 0x prefix`,
      { path },
    );
  }
  return hex;
}

/** @param {string} network @returns {network is Network} */
function isNetwork(network) {
  return network === 'solana' || network === 'base';
}

/** @param {string} network @returns {UsageError} */
function unknownNetwork(network) {
  return new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}

/** @param {string} path @returns {UsageError} */
function refuses(path) {
  return new UsageError(
    'usage',
    `usage: key file ${path} already exists; import refuses to overwrite`,
    { path },
  );
}
