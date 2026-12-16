import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {'solana' | 'base'} Network */

const DIRECTORY_NAME = '.agent-pocket-money';

/**
 * Resolve the state home: the `AGENT_POCKET_MONEY_HOME` override when set,
 * otherwise `~/.agent-pocket-money`. Pure: it never touches the filesystem.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string} absolute state home
 */
export function resolveHome(env = process.env) {
  const override = env.AGENT_POCKET_MONEY_HOME;
  if (override === undefined || override === '') {
    return join(homedir(), DIRECTORY_NAME);
  }
  return override;
}

/**
 * @param {string} home
 * @returns {string} `$home/keys`
 */
export function keysDir(home) {
  return join(home, 'keys');
}

/**
 * @param {string} home
 * @param {Cluster} cluster
 * @param {Network} network
 * @returns {string} `$home/keys/<cluster>/<network>.key`
 */
export function clusterKeyPath(home, cluster, network) {
  return join(keysDir(home), cluster, `${network}.key`);
}

/**
 * @param {string} home
 * @param {Network} network
 * @returns {string} `$home/keys/<network>.key`
 */
export function legacyKeyPath(home, network) {
  return join(keysDir(home), `${network}.key`);
}

/**
 * The one read resolver. Mainnet always reads its own cluster path; testnet
 * falls back to the 0.2.x layout only when the cluster path is absent. It never
 * writes, copies or chmods a legacy key.
 *
 * @param {string} home
 * @param {Cluster} cluster
 * @param {Network} network
 * @returns {string}
 */
export function keyPath(home, cluster, network) {
  const path = clusterKeyPath(home, cluster, network);
  if (cluster === 'testnet' && !existsSync(path)) return legacyKeyPath(home, network);
  return path;
}

/**
 * @param {string} home
 * @returns {string} `$home/policy.json`
 */
export function policyPath(home) {
  return join(home, 'policy.json');
}

/**
 * @param {string} home
 * @returns {string} `$home/ledger.jsonl`
 */
export function ledgerPath(home) {
  return join(home, 'ledger.jsonl');
}

/**
 * @param {string} home
 * @returns {string} `$home/state.lock`
 */
export function lockPath(home) {
  return join(home, 'state.lock');
}

/**
 * @param {string} home
 * @returns {string} `$home/pending`
 */
export function pendingDir(home) {
  return join(home, 'pending');
}

/**
 * @param {string} home
 * @param {string} id request id
 * @returns {string} `$home/pending/<id>.json`
 */
export function pendingPath(home, id) {
  return join(pendingDir(home), `${id}.json`);
}
