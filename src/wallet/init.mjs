import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { ledgerPath, policyPath } from '../shared/paths.mjs';
import { DEFAULT_CLUSTER } from '../net/cluster.mjs';

const DIR_MODE = 0o700;
const POLICY_MODE = 0o444;
const LEDGER_MODE = 0o600;
const POLICY_TEMPLATE = new URL('../../policy.example.json', import.meta.url);

/**
 * Create the state home before the lock is taken. `withLock` opens
 * `$home/state.lock`, so the directory must exist first.
 *
 * @param {string} home
 * @returns {void}
 */
export function ensureHome(home) {
  mkdirSync(home, { recursive: true, mode: DIR_MODE });
}

/**
 * Create `policy.json` (`0444`) and an empty `ledger.jsonl` (`0600`) only when
 * they are absent. Ruling R10: an existing policy or ledger is never
 * overwritten, because only a human edits those files by hand. A new policy is
 * written for `cluster`, testnet when the caller has no explicit cluster.
 *
 * @param {string} home
 * @param {import('../net/cluster.mjs').Cluster} [cluster]
 * @returns {void}
 */
export function ensureInitialState(home, cluster = DEFAULT_CLUSTER) {
  const policy = policyPath(home);
  if (!existsSync(policy)) {
    const template = JSON.parse(readFileSync(POLICY_TEMPLATE, 'utf8'));
    template.cluster = cluster;
    writeFileSync(policy, `${JSON.stringify(template, null, 2)}\n`, {
      mode: POLICY_MODE,
      flag: 'wx',
    });
    chmodSync(policy, POLICY_MODE);
  }

  const ledger = ledgerPath(home);
  if (!existsSync(ledger)) {
    writeFileSync(ledger, '', { mode: LEDGER_MODE, flag: 'wx' });
    chmodSync(ledger, LEDGER_MODE);
  }
}
