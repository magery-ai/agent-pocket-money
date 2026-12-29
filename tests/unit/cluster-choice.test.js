import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activeCluster,
  activeClusterOrDefault,
  assertFlagCluster,
} from '../../src/cli/cluster-choice.mjs';
import { UsageError } from '../../src/shared/errors.mjs';
import { policyPath } from '../../src/shared/paths.mjs';

const limits = {
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '1', maxPerDay: '10' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
  base: {
    ETH: { maxPerSend: '1', maxPerDay: '10' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
};

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-cluster-choice-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writePolicy(home, policy) {
  writeFileSync(policyPath(home), `${JSON.stringify(policy, null, 2)}\n`);
}

test('the policy decides the cluster and a flag can only downgrade', () => {
  const home = tempHome();
  assert.equal(activeClusterOrDefault({ home }), 'testnet');
  assert.throws(() => activeClusterOrDefault({ home, requested: 'mainnet' }), (e) => e instanceof UsageError);

  writePolicy(home, { cluster: 'testnet', ...limits });
  assert.equal(activeCluster({ home }), 'testnet');
  assert.equal(activeCluster({ home, requested: 'testnet' }), 'testnet');
  assert.throws(() => activeCluster({ home, requested: 'mainnet' }), (e) => e instanceof UsageError && String(e.detail.path) === policyPath(home));

  writePolicy(home, { cluster: 'mainnet', ...limits });
  assert.equal(activeCluster({ home }), 'mainnet');
  assert.equal(activeCluster({ home, requested: 'mainnet' }), 'mainnet');
  assert.equal(activeCluster({ home, requested: 'testnet' }), 'testnet');
  assert.throws(() => assertFlagCluster('devnet'), (e) => e instanceof UsageError);
});
