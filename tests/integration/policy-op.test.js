import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { showPolicy } from '../../src/ops/policy.mjs';
import { renderPolicyHuman } from '../../src/cli/render/policy.mjs';
import { UsageError } from '../../src/shared/errors.mjs';
import { ledgerPath, lockPath, policyPath } from '../../src/shared/paths.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-policy-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** Deterministic, offline adapters keyed by network. */
function fakeAdapters() {
  return {
    solana: makeFakeAdapter({ network: 'solana' }),
    base: makeFakeAdapter({ network: 'base' }),
  };
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writePolicy(home, policy) {
  const path = policyPath(home);
  writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`);
  chmodSync(path, 0o444);
}

/**
 * @param {Partial<import('../../src/ledger/schema.mjs').SignedFields>} [overrides]
 * @returns {import('../../src/ledger/schema.mjs').SignedRow}
 */
function signedFor(overrides = {}) {
  return signedRow(/** @type {import('../../src/ledger/schema.mjs').SignedFields} */ ({
    id: ID_A,
    ts: `${DAY}T08:00:00.000Z`,
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '3',
    to: 'destination',
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'signature',
    raw: 'bytes',
    ...overrides,
  }));
}

const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);

const POLICY = {
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '2', maxPerDay: '10' },
  },
  base: {
    ETH: { maxPerSend: '0.001', maxPerDay: '0.002' },
    USDC: { maxPerSend: '1', maxPerDay: '5' },
  },
};

test('showPolicy reports the path, mode, four canonical limits, and remainingToday', () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  appendRow(home, signedFor());
  appendRow(home, signedFor({
    id: ID_B,
    network: 'base',
    asset: 'ETH',
    amount: '0.0005',
    fee: '0.0001',
    feeAsset: 'ETH',
  }));

  const result = showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.equal(result.path, policyPath(home));
  assert.equal(result.mode, 'confirm');
  assert.deepEqual(result.limits, {
    solana: {
      SOL: { maxPerSend: '0.5', maxPerDay: '1' },
      USDC: { maxPerSend: '2', maxPerDay: '10' },
    },
    base: {
      ETH: { maxPerSend: '0.001', maxPerDay: '0.002' },
      USDC: { maxPerSend: '1', maxPerDay: '5' },
    },
  });
  assert.deepEqual(result.remainingToday, {
    solana: { SOL: '1', USDC: '7' },
    base: { ETH: '0.0015', USDC: '5' },
  });
});

test('policy reports the cluster and marks a legacy layout', () => {
  const home = tempHome();
  writePolicy(home, { cluster: 'testnet', ...POLICY });

  const view = showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.equal(view.cluster, 'testnet');
  assert.equal(view.legacyLayout, false);
  assert.deepEqual(renderPolicyHuman(view).split('\n').slice(0, 3), [
    `policy: ${policyPath(home)}`,
    'cluster: testnet',
    'mode:   confirm',
  ]);

  const legacyHome = tempHome();
  writePolicy(legacyHome, POLICY);

  const legacy = showPolicy({ cluster: 'testnet', home: legacyHome, adapters: fakeAdapters(), now: NOW });

  assert.equal(legacy.cluster, 'testnet');
  assert.equal(legacy.legacyLayout, true);
  assert.equal(
    renderPolicyHuman(legacy).split('\n')[3],
    'policy: legacy layout, read as testnet',
  );
});

test('remainingToday never goes below zero', () => {
  const home = tempHome();
  writePolicy(home, {
    mode: 'confirm',
    solana: {
      SOL: { maxPerSend: '0', maxPerDay: '0' },
      USDC: { maxPerSend: '1', maxPerDay: '1' },
    },
    base: {
      ETH: { maxPerSend: '0', maxPerDay: '0' },
      USDC: { maxPerSend: '0', maxPerDay: '0' },
    },
  });
  appendRow(home, signedFor({ amount: '2' }));

  const result = showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.deepEqual(result.remainingToday, {
    solana: { SOL: '0', USDC: '0' },
    base: { ETH: '0', USDC: '0' },
  });
});

test('showPolicy reports a missing policy as a UsageError', () => {
  const home = tempHome();

  assert.throws(
    () => showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
});

test('showPolicy writes nothing and appends no ledger rows', () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  appendRow(home, signedFor());

  const filesBefore = readdirSync(home, { recursive: true }).map(String).sort();
  const policyBefore = readFileSync(policyPath(home));
  const ledgerBefore = readFileSync(ledgerPath(home));
  const rowsBefore = readRows(home).length;

  showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.deepEqual(readdirSync(home, { recursive: true }).map(String).sort(), filesBefore);
  assert.deepEqual(readFileSync(policyPath(home)), policyBefore);
  assert.deepEqual(readFileSync(ledgerPath(home)), ledgerBefore);
  assert.equal(readRows(home).length, rowsBefore);
  assert.equal(existsSync(lockPath(home)), false);
});

test('policy --cluster can downgrade to testnet and refuses an unrecorded mainnet flag', async () => {
  const mainnetHome = tempHome();
  writePolicy(mainnetHome, { cluster: 'mainnet', ...POLICY });
  const adapters = fakeAdapters();

  const noFlag = await runDispatch(['policy'], mainnetHome, adapters);
  assert.equal(noFlag.code, 0);
  assert.match(noFlag.out, /^cluster: mainnet$/m);

  const downgrade = await runDispatch(['policy', '--cluster', 'testnet'], mainnetHome, adapters);
  assert.equal(downgrade.code, 0);
  assert.match(downgrade.out, /^cluster: testnet$/m);

  const testnetHome = tempHome();
  writePolicy(testnetHome, { cluster: 'testnet', ...POLICY });
  const refused = await runDispatch(['policy', '--cluster', 'mainnet'], testnetHome, adapters);
  assert.equal(refused.code, 2);
  assert.match(refused.err, new RegExp(policyPath(testnetHome)));
  assert.match(refused.err, /cluster/);
});
