import { homedir } from 'node:os';
import { join } from 'node:path';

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
 * @returns {string} `$home/keys/solana.key`
 */
export function solanaKeyPath(home) {
  return join(keysDir(home), 'solana.key');
}

/**
 * @param {string} home
 * @returns {string} `$home/keys/base.key`
 */
export function baseKeyPath(home) {
  return join(keysDir(home), 'base.key');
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
