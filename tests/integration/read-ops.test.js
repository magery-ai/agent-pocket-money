import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { showBalance } from '../../src/ops/balance.mjs';
import { showReceive } from '../../src/ops/receive.mjs';
import { UsageError } from '../../src/shared/errors.mjs';
import {
  clusterKeyPath,
  keysDir,
  ledgerPath,
  legacyKeyPath,
  lockPath,
  policyPath,
} from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const RESETS = '12h 0m';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-read-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/**
 * Deterministic, offline adapters keyed by network. Balances are canonical
 * decimals; the fakes pass them through unchanged.
 * @param {{ solana?: Record<string, string>, base?: Record<string, string> }} [overrides]
 */
function fakeAdapters(overrides = {}) {
  return {
    solana: makeFakeAdapter({
      network: 'solana',
      balances: { SOL: '0.42', USDC: '3.2', ...overrides.solana },
    }),
    base: makeFakeAdapter({
      network: 'base',
      balances: { ETH: '0.001', USDC: '3.2', ...overrides.base },
    }),
  };
}

/** @param {string} home */
function seedKeys(home) {
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), SOLANA_KEY);
  writeKeyFile(clusterKeyPath(home, 'testnet', 'base'), BASE_KEY);
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writePolicy(home, policy) {
  const path = policyPath(home);
  writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`);
  chmodSync(path, 0o444);
}

/** @param {string} home */
function writeMainnetPolicy(home) {
  const path = policyPath(home);
  if (existsSync(path)) chmodSync(path, 0o644);
  writePolicy(home, { ...OPEN_POLICY, cluster: 'mainnet' });
}

const OPEN_POLICY = {
  cluster: 'testnet',
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '0.5' },
    USDC: { maxPerSend: '4', maxPerDay: '5' },
  },
  base: {
    ETH: { maxPerSend: '0.001', maxPerDay: '0.002' },
    USDC: { maxPerSend: '4', maxPerDay: '5' },
  },
};

const CLOSED_POLICY = {
  cluster: 'testnet',
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0', maxPerDay: '0' },
    USDC: { maxPerSend: '0', maxPerDay: '0' },
  },
  base: {
    ETH: { maxPerSend: '0', maxPerDay: '0' },
    USDC: { maxPerSend: '0', maxPerDay: '0' },
  },
};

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
    amount: '2.5',
    to: 'destination',
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-a',
    raw: 'bytes',
    ...overrides,
  }));
}

test('receive derives the address from the stored key without taking a lock', () => {
  const home = tempHome();
  const adapters = fakeAdapters();
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), SOLANA_KEY);

  const result = showReceive({ home, network: 'solana', adapters, cluster: 'testnet' });

  assert.deepEqual(result, {
    network: 'solana',
    address: adapters.solana.addressOf(SOLANA_KEY),
    cluster: 'testnet',
    keyPath: clusterKeyPath(home, 'testnet', 'solana'),
    legacy: false,
  });
  assert.equal(existsSync(lockPath(home)), false);
});

test('receive refuses an unknown network before reading any key', () => {
  const home = tempHome();
  const adapters = fakeAdapters();

  assert.throws(
    () => showReceive({ home, network: 'polygon', adapters, cluster: 'testnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  assert.equal(adapters.solana.calls.addressOf, 0);
  assert.equal(existsSync(lockPath(home)), false);
});

test('receive reports a missing key naming the network and path, never the key', () => {
  const home = tempHome();

  assert.throws(
    () => showReceive({ home, network: 'base', adapters: fakeAdapters(), cluster: 'testnet' }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(error.reason, 'usage');
      assert.match(error.message, /base/);
      assert.ok(error.message.includes(legacyKeyPath(home, 'base')));
      assert.equal(error.message.includes(BASE_KEY), false);
      assert.deepEqual(error.detail, { network: 'base', path: legacyKeyPath(home, 'base') });
      return true;
    },
  );
  assert.equal(existsSync(lockPath(home)), false);
});

test('a legacy testnet key is read for testnet and never for mainnet', async () => {
  const home = tempHome();
  writePolicy(home, { ...OPEN_POLICY, cluster: 'testnet' });
  mkdirSync(keysDir(home), { recursive: true });
  writeFileSync(legacyKeyPath(home, 'solana'), SOLANA_KEY, { mode: 0o600 });
  const adapters = fakeAdapters();

  const result = showReceive({ home, network: 'solana', adapters, cluster: 'testnet' });

  assert.equal(result.legacy, true);
  assert.equal(result.keyPath, legacyKeyPath(home, 'solana'));
  assert.equal(result.address, adapters.solana.addressOf(SOLANA_KEY));

  await assert.rejects(
    showBalance({ home, adapters, now: NOW, cluster: 'mainnet' }),
    (error) => error instanceof UsageError
      && error.message.includes(clusterKeyPath(home, 'mainnet', 'solana')),
  );
});

test('balance returns both networks with canonical balances passed through unchanged', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const result = await showBalance({ home, adapters, now: NOW, cluster: 'testnet' });

  assert.deepEqual(result, {
    cluster: 'testnet',
    networks: [
      {
        network: 'solana',
        assets: [
          { symbol: 'SOL', balance: '0.42', remainingToday: '0.5', resetsIn: RESETS, closed: false },
          { symbol: 'USDC', balance: '3.2', remainingToday: '5', resetsIn: RESETS, closed: false },
        ],
      },
      {
        network: 'base',
        assets: [
          { symbol: 'ETH', balance: '0.001', remainingToday: '0.002', resetsIn: RESETS, closed: false },
          { symbol: 'USDC', balance: '3.2', remainingToday: '5', resetsIn: RESETS, closed: false },
        ],
      },
    ],
    openNotes: [],
  });
  assert.equal(result.networks[0].assets[1].balance, '3.2');
  const usdcCall = /** @type {[string, import('../../src/net/adapter.mjs').Asset]} */ (
    /** @type {unknown} */ (adapters.solana.log.balanceOf[1])
  );
  assert.equal(usdcCall[1].symbol, 'USDC');
});

test('a closed policy reports exactly 0.00 left, closed, and no countdown', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, CLOSED_POLICY);

  const result = await showBalance({ home, adapters: fakeAdapters(), now: NOW, cluster: 'testnet' });

  for (const { assets } of result.networks) {
    for (const asset of assets) {
      assert.equal(asset.remainingToday, '0.00');
      assert.equal(asset.closed, true);
      assert.equal(asset.resetsIn, null);
    }
  }
  // A closed policy never hides a funded balance.
  assert.equal(result.networks[0].assets[0].balance, '0.42');
  assert.deepEqual(result.openNotes, []);
});

test('an open signed row lowers remainingToday and is explained by its note', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const before = await showBalance({ home, adapters, now: NOW, cluster: 'testnet' });
  assert.equal(before.networks[0].assets[1].remainingToday, '5');
  assert.deepEqual(before.openNotes, []);

  appendRow(home, signedFor());
  appendRow(home, signedFor({
    id: ID_B,
    network: 'base',
    asset: 'ETH',
    amount: '0.0005',
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: 'sig-b',
  }));

  const after = await showBalance({ home, adapters, now: NOW, cluster: 'testnet' });
  assert.equal(after.networks[0].assets[1].remainingToday, '2.5');
  assert.equal(after.networks[1].assets[0].remainingToday, '0.0015');
  assert.deepEqual(after.openNotes, [
    "note: 1 unresolved send holds 2.5 of today's limit; run `status sig-a`",
    "note: 1 unresolved send holds 0.0005 of today's limit; run `status sig-b`",
  ]);
});

test('a mainnet open row does not reduce the testnet budget or appear in testnet openNotes', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  appendRow(home, signedFor({
    id: ID_B, cluster: 'mainnet', amount: '2.5', hash: 'sig-mainnet',
  }));

  const result = await showBalance({
    home, adapters: fakeAdapters(), now: NOW, cluster: 'testnet',
  });

  assert.equal(result.networks[0].assets[1].remainingToday, '5');
  assert.equal(result.networks[1].assets[1].remainingToday, '5');
  assert.deepEqual(result.openNotes, []);
});

test('a one-network wallet omits the network without a key', async () => {
  const home = tempHome();
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), SOLANA_KEY);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const result = await showBalance({ home, adapters, now: NOW, cluster: 'testnet' });

  assert.deepEqual(result.networks.map(({ network }) => network), ['solana']);
  assert.equal(adapters.base.calls.balanceOf, 0);
  assert.equal(adapters.base.calls.addressOf, 0);
});

test('balance refuses when no network has a key', async () => {
  const home = tempHome();
  writePolicy(home, OPEN_POLICY);

  await assert.rejects(
    showBalance({ home, adapters: fakeAdapters(), now: NOW, cluster: 'testnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  assert.equal(existsSync(lockPath(home)), false);
});

test('the reads create no lock, append no rows, and call no write-side adapter method', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  appendRow(home, signedFor());
  const adapters = fakeAdapters();

  const filesBefore = readdirSync(home, { recursive: true }).map(String).sort();
  const policyBefore = readFileSync(policyPath(home));
  const ledgerBefore = readFileSync(ledgerPath(home));
  const rowsBefore = readRows(home).length;

  await showBalance({ home, adapters, now: NOW, cluster: 'testnet' });
  showReceive({ home, network: 'solana', adapters, cluster: 'testnet' });

  assert.deepEqual(readdirSync(home, { recursive: true }).map(String).sort(), filesBefore);
  assert.deepEqual(readFileSync(policyPath(home)), policyBefore);
  assert.deepEqual(readFileSync(ledgerPath(home)), ledgerBefore);
  assert.equal(readRows(home).length, rowsBefore);
  assert.equal(existsSync(lockPath(home)), false);
  for (const adapter of [adapters.solana, adapters.base]) {
    assert.equal(adapter.calls.statusOf, 0);
    assert.equal(adapter.calls.buildAndSign, 0);
    assert.equal(adapter.calls.broadcast, 0);
    assert.equal(adapter.calls.estimateFee, 0);
    assert.equal(adapter.calls.preflight, 0);
  }
});

test('--cluster testnet is always allowed; --cluster mainnet needs a mainnet policy', async () => {
  const home = tempHome();
  seedKeys(home);
  writeKeyFile(clusterKeyPath(home, 'mainnet', 'solana'), SOLANA_KEY);
  writeKeyFile(clusterKeyPath(home, 'mainnet', 'base'), BASE_KEY);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  // policy cluster testnet
  const testnet = await runDispatch(['balance', '--cluster', 'testnet'], home, adapters);
  assert.equal(testnet.code, 0);
  assert.match(testnet.out, /^cluster: testnet$/m);
  const refused = await runDispatch(['balance', '--cluster', 'mainnet'], home, adapters);
  assert.equal(refused.code, 2);
  assert.match(refused.err, new RegExp(policyPath(home)));
  assert.match(refused.err, /cluster/);

  // policy cluster mainnet
  writeMainnetPolicy(home);
  const allowed = await runDispatch(['balance', '--cluster', 'mainnet'], home, adapters);
  assert.equal(allowed.code, 0);
  assert.match(allowed.out, /^cluster: mainnet$/m);
  const downgrade = await runDispatch(['balance', '--cluster', 'testnet'], home, adapters);
  assert.equal(downgrade.code, 0);
  assert.match(downgrade.out, /^cluster: testnet$/m);
  const noFlag = await runDispatch(['balance'], home, adapters);
  assert.equal(noFlag.code, 0);
  assert.match(noFlag.out, /mainnet/);
});
