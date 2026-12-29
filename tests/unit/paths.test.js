import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import {
  clusterKeyPath,
  keyPath,
  keysDir,
  ledgerPath,
  legacyKeyPath,
  lockPath,
  pendingDir,
  pendingPath,
  policyPath,
  resolveHome,
} from '../../src/shared/paths.mjs';
import { shortAddress } from '../../src/wallet/address.mjs';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-key-'));
}

test('resolveHome prefers the override and otherwise uses ~/.agent-pocket-money', () => {
  const home = tempHome();
  assert.equal(resolveHome({ AGENT_POCKET_MONEY_HOME: home }), home);
  assert.equal(resolveHome({}), join(homedir(), '.agent-pocket-money'));
});

test('every state path lives under the home and is absolute', () => {
  const home = tempHome();
  const id = '01JY0000000000000000000000';
  const expected = {
    keysDir: join(home, 'keys'),
    clusterKeyPath: join(home, 'keys', 'testnet', 'solana.key'),
    legacyKeyPath: join(home, 'keys', 'base.key'),
    policyPath: join(home, 'policy.json'),
    ledgerPath: join(home, 'ledger.jsonl'),
    lockPath: join(home, 'state.lock'),
    pendingDir: join(home, 'pending'),
    pendingPath: join(home, 'pending', `${id}.json`),
  };
  const actual = {
    keysDir: keysDir(home),
    clusterKeyPath: clusterKeyPath(home, 'testnet', 'solana'),
    legacyKeyPath: legacyKeyPath(home, 'base'),
    policyPath: policyPath(home),
    ledgerPath: ledgerPath(home),
    lockPath: lockPath(home),
    pendingDir: pendingDir(home),
    pendingPath: pendingPath(home, id),
  };
  assert.deepEqual(actual, expected);
  for (const path of Object.values(actual)) {
    assert.equal(isAbsolute(path), true, `${path} is absolute`);
  }
});

test('resolves per-cluster paths and the legacy testnet fallback, never for mainnet', () => {
  const home = tempHome();
  assert.equal(clusterKeyPath(home, 'testnet', 'solana'), join(home, 'keys', 'testnet', 'solana.key'));
  assert.equal(clusterKeyPath(home, 'mainnet', 'base'), join(home, 'keys', 'mainnet', 'base.key'));
  assert.equal(legacyKeyPath(home, 'base'), join(home, 'keys', 'base.key'));

  assert.equal(keyPath(home, 'testnet', 'solana'), legacyKeyPath(home, 'solana'));

  mkdirSync(keysDir(home), { recursive: true });
  writeFileSync(legacyKeyPath(home, 'solana'), 'aa'.repeat(32), { mode: 0o600 });
  assert.equal(keyPath(home, 'testnet', 'solana'), legacyKeyPath(home, 'solana'));
  assert.equal(keyPath(home, 'mainnet', 'solana'), clusterKeyPath(home, 'mainnet', 'solana'));

  mkdirSync(join(home, 'keys', 'testnet'), { recursive: true });
  writeFileSync(clusterKeyPath(home, 'testnet', 'solana'), 'bb'.repeat(32), { mode: 0o600 });
  assert.equal(keyPath(home, 'testnet', 'solana'), clusterKeyPath(home, 'testnet', 'solana'));
});

test('shortAddress keeps the first four characters for human output', () => {
  const home = tempHome();
  assert.equal(shortAddress('7xKXm3nPqRstUvWxYz'), '7xKX...');
  assert.equal(shortAddress('0x1234567890abcdef'), '0x12...');
  assert.ok(isAbsolute(home));
});
