import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, spentToday } from '../../src/ledger/fold.mjs';
import { approvePending, createPending, listPending } from '../../src/ledger/pending.mjs';
import { resolve } from '../../src/ledger/resolve.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { send } from '../../src/ops/send.mjs';
import { requestSend } from '../../src/ops/send-request.mjs';
import {
  ApprovalRequired,
  ChainError,
  PolicyDenied,
  TooManyRequests,
  UnknownOutcome,
  UsageError,
} from '../../src/shared/errors.mjs';
import { intentHash } from '../../src/shared/json.mjs';
import {
  clusterKeyPath,
  keyPath,
  lockPath,
  pendingDir,
  pendingPath,
  policyPath,
} from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const LATER = new Date(`${DAY}T12:00:01.000Z`);
const TTL_MS = 15 * 60 * 1000;
const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
const BASE_TO = '0xabcdef0123456789abcdef0123456789abcdef01';
const BASE_TO_MIXED = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const OTHER_BASE_TO = `0x${'22'.repeat(20)}`;
const ROW_TO = `0x${'11'.repeat(20)}`;
const REQUEST_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-send-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/**
 * Deterministic, offline adapters. The optional status drives `statusOf`;
 * the default `settled` matches the shared fake. `base` replaces individual
 * Base methods, e.g. a throwing `broadcast`.
 * @param {{ status?: 'settled' | 'failed' | 'unknown',
 *   base?: Partial<import('../helpers/fake-adapter.mjs').FakeOptions> }} [options]
 */
function fakeAdapters(options = {}) {
  return {
    solana: makeFakeAdapter({
      network: 'solana',
      balances: { SOL: '1', USDC: '100' },
      status: options.status,
    }),
    base: makeFakeAdapter({
      network: 'base',
      balances: { ETH: '1', USDC: '100' },
      status: options.status,
      ...options.base,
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

const OPEN_POLICY = {
  cluster: 'testnet',
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
  base: {
    ETH: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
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

const AUTO_POLICY = { ...OPEN_POLICY, mode: 'auto' };

const LIMITED_POLICY = {
  ...OPEN_POLICY,
  base: {
    ...OPEN_POLICY.base,
    USDC: { maxPerSend: '10', maxPerDay: '2' },
  },
};

/** @returns {{ sinks: { stdout: (text: string) => void, stderr: (text: string) => void }, out: () => string, err: () => string }} */
function captureIo() {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  return {
    sinks: { stdout: (text) => out.push(text), stderr: (text) => err.push(text) },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

const SEND_ARGS = ['send', '--network', 'solana', '--asset', 'USDC', '--to', SOL_TO, '--amount', '1.25'];

test('a closed policy denies with per-send before any request file or signature', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, CLOSED_POLICY);
  const adapters = fakeAdapters();

  await assert.rejects(
    requestSend({ cluster: 'testnet', home, network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof PolicyDenied);
      assert.equal(error.reason, 'per-send-limit');
      return true;
    },
  );

  assert.equal(existsSync(pendingDir(home)), false);
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.solana.calls.broadcast, 0);
  assert.equal(existsSync(lockPath(home)), false);
});

test('a new request writes one 0600 pending file with canonical terms and exits via requestId', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const result = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO_MIXED, amount: '1.2500', adapters, now: NOW,
  });

  assert.equal(result.mode, 'confirm');
  assert.equal(result.status, 'new');
  assert.equal(result.cluster, 'testnet');
  assert.match(result.requestId ?? '', /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.equal(result.requestId?.length, 26);
  assert.equal(result.hash, null);
  assert.equal(result.outcome, null);
  assert.equal(result.network, 'base');
  assert.equal(result.asset, 'USDC');
  assert.equal(result.to, BASE_TO);
  assert.equal(result.amount, '1.25');
  assert.equal(result.fee, '0.0001');
  assert.equal(result.feeAsset, 'ETH');
  assert.equal(result.expiresAt, new Date(NOW.getTime() + TTL_MS).toISOString());

  const files = readdirSync(pendingDir(home));
  assert.deepEqual(files, [`${result.requestId}.json`]);
  const path = pendingPath(home, /** @type {string} */ (result.requestId));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const pending = JSON.parse(readFileSync(path, 'utf8'));
  assert.deepEqual(Object.keys(pending).sort(), [
    'amount', 'asset', 'cluster', 'code', 'createdAt', 'expiresAt', 'feeAsset', 'feeEstimate',
    'id', 'intentHash', 'network', 'policyMode', 'to', 'v',
  ]);
  assert.equal(pending.v, 1);
  assert.equal(pending.id, result.requestId);
  assert.equal(pending.createdAt, NOW.toISOString());
  assert.equal(pending.expiresAt, new Date(NOW.getTime() + TTL_MS).toISOString());
  assert.equal(pending.cluster, 'testnet');
  assert.equal(pending.network, 'base');
  assert.equal(pending.asset, 'USDC');
  assert.equal(pending.to, BASE_TO);
  assert.equal(pending.amount, '1.25');
  assert.equal(pending.feeEstimate, '0.0001');
  assert.equal(pending.feeAsset, 'ETH');
  assert.equal(pending.policyMode, 'confirm');
  assert.equal(pending.intentHash, intentHash({
    network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25',
  }));
  assert.match(pending.intentHash, /^[0-9a-f]{64}$/);
  assert.equal(pending.approvedAt, undefined);

  assert.equal(adapters.base.calls.estimateFee, 1);
  assert.equal(adapters.base.calls.balanceOf, 2);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
  assert.equal(existsSync(lockPath(home)), false);
});

test('send throws ApprovalRequired carrying the request result object', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  await assert.rejects(
    send({ cluster: 'testnet', home, network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalRequired);
      assert.equal(error.reason, 'approval-required');
      assert.equal(error.detail.id, readPendingId(home));
      const result = /** @type {{ status: string, hash: null, outcome: null }} */ (error.detail.result);
      assert.equal(result.status, 'new');
      assert.equal(result.hash, null);
      assert.equal(result.outcome, null);
      return true;
    },
  );
});

test('request ids sort by creation time in the pending directory', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const first = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1', adapters, now: NOW,
  });
  const second = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '2', adapters, now: LATER,
  });

  assert.ok(/** @type {string} */ (first.requestId) < /** @type {string} */ (second.requestId));
  assert.deepEqual(readdirSync(pendingDir(home)).sort(), [
    `${first.requestId}.json`,
    `${second.requestId}.json`,
  ]);
});

test('an identical second send reuses the live request and writes no second file', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const first = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO_MIXED, amount: '1.25', adapters, now: NOW,
  });
  const second = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.2500', adapters, now: LATER,
  });

  assert.equal(second.status, 'reused');
  assert.equal(second.requestId, first.requestId);
  assert.equal(second.to, first.to);
  assert.equal(second.amount, first.amount);
  assert.equal(second.fee, first.fee);
  assert.equal(second.expiresAt, first.expiresAt);
  assert.equal(second.hash, null);
  assert.equal(second.outcome, null);
  assert.equal(readdirSync(pendingDir(home)).length, 1);

  const io = captureIo();
  const code = await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1.25',
  ], { home, adapters, now: new Date(`${DAY}T12:00:02.000Z`), ...io.sinks });
  assert.equal(code, 11);
  assert.equal(io.err(), '');
  assert.equal(io.out().split('\n')[0], 'existing request reused');
  assert.equal(readdirSync(pendingDir(home)).length, 1);
});

test('an identical intent on the other cluster stays a separate request', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const mainnet = createPending(home, {
    id: REQUEST_ID,
    now: NOW,
    intent: { cluster: 'mainnet', network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25' },
    feeEstimate: '0.0001',
    feeAsset: 'ETH',
    policyMode: 'confirm',
  });
  const adapters = fakeAdapters();

  const result = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW,
  });

  assert.equal(mainnet.cluster, 'mainnet');
  assert.equal(result.status, 'new');
  assert.notEqual(result.requestId, REQUEST_ID);
  assert.equal(result.cluster, 'testnet');
  assert.equal(listPending(home).length, 2);
});

test('an identical send after approval reports already-approved and keeps one file', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const first = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW,
  });
  approvePending(home, /** @type {string} */ (first.requestId), NOW);
  const second = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: LATER,
  });

  assert.equal(second.status, 'already-approved');
  assert.equal(second.requestId, first.requestId);
  assert.equal(readdirSync(pendingDir(home)).length, 1);
});

test('ten live requests refuse an eleventh distinct intent with the live ids', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const created = [];
  for (let index = 1; index <= 10; index += 1) {
    const amount = `0.${String(index).padStart(3, '0')}`;
    created.push(await requestSend({
      cluster: 'testnet',
      home, network: 'base', asset: 'USDC', to: BASE_TO, amount, adapters, now: NOW,
    }));
  }
  const liveIds = listPending(home).map((row) => row.id);
  assert.deepEqual(liveIds, created.map((row) => row.requestId).sort());

  await assert.rejects(
    requestSend({
      cluster: 'testnet',
      home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '0.011', adapters, now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof TooManyRequests);
      assert.equal(error.reason, 'too-many-requests');
      assert.deepEqual(/** @type {string[]} */ (error.detail.ids), liveIds);
      for (const id of liveIds) assert.ok(error.message.includes(id));
      return true;
    },
  );

  assert.equal(readdirSync(pendingDir(home)).length, 10);

  const io = captureIo();
  const code = await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '0.012',
  ], { home, adapters, now: NOW, ...io.sinks });
  assert.equal(code, 13);
  assert.equal(io.out(), '');
  assert.match(io.err(), /^too-many-requests: /);
});

test('an open signed row with the identical intent is re-broadcast without a request', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters({ status: 'unknown' });
  const row = signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '2.5',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xrow-hash',
    raw: '0xrow-raw',
  });
  appendRow(home, row);

  const result = await requestSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '2.5', adapters, now: NOW,
  });

  assert.equal(result.status, 're-broadcast');
  assert.equal(result.mode, 'confirm');
  assert.equal(result.requestId, null);
  assert.equal(result.hash, '0xrow-hash');
  assert.equal(result.outcome, 'unknown');
  assert.equal(result.network, 'base');
  assert.equal(result.asset, 'USDC');
  assert.equal(result.to, BASE_TO);
  assert.equal(result.amount, '2.5');
  assert.equal(result.fee, '0.0001');
  assert.equal(result.feeAsset, 'ETH');
  assert.equal('expiresAt' in result, false);

  assert.equal(adapters.base.calls.broadcast, 1);
  assert.deepEqual(adapters.base.log.broadcast[0], ['0xrow-raw']);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.estimateFee, 0);
  assert.equal(adapters.base.calls.balanceOf, 0);
  assert.equal(adapters.base.calls.statusOf, 1);
  assert.equal(existsSync(pendingDir(home)), false);
  assert.equal(readRows(home).length, 1);
  assert.equal(existsSync(lockPath(home)), false);
});

test('send throws UnknownOutcome for a re-broadcast and keeps the result object', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters({ status: 'unknown' });
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '2.5',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xrow-hash',
    raw: '0xrow-raw',
  }));

  await assert.rejects(
    send({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '2.5', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(error.reason, 'unknown-outcome');
      assert.equal(error.detail.hash, '0xrow-hash');
      const result = /** @type {{ status: string, outcome: string }} */ (error.detail.result);
      assert.equal(result.status, 're-broadcast');
      assert.equal(result.outcome, 'unknown');
      return true;
    },
  );
});

test('a re-broadcast transport failure is unknown 5 and leaves the open row signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '2.5',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xrow-hash',
    raw: '0xrow-raw',
  }));
  const adapters = fakeAdapters({
    status: 'unknown',
    base: { broadcast: async () => { throw new Error('connection reset'); } },
  });
  const io = captureIo();

  const code = await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2.5',
  ], { home, adapters, now: NOW, ...io.sinks });

  assert.equal(code, 5);
  assert.match(io.out(), /^sent\n/);
  assert.ok(io.out().includes('hash:    0xrow-hash'));
  assert.ok(io.out().includes('outcome: unknown'));
  assert.match(io.err(), /^unknown: /);
  assert.equal(io.err().includes('connection reset'), false);

  const rows = readRows(home);
  assert.equal(rows.length, 1);
  assert.equal(rows.some((row) => row.type === 'failed' || row.type === 'settled'), false);
  assert.equal(fold(rows, NOW, 'testnet').openRows.length, 1);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
  assert.equal(existsSync(pendingDir(home)), false);
});

test('a re-broadcast definitive rejection is unknown 5 and leaves the row open (R37)', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '2.5',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xrow-hash',
    raw: '0xrow-raw',
  }));
  const adapters = fakeAdapters({
    status: 'unknown',
    base: {
      broadcast: async () => {
        throw new ChainError(
          'chain-error',
          'chain-error: the base node rejected the transaction',
          { network: 'base', method: 'broadcast', definitive: true },
        );
      },
    },
  });
  const io = captureIo();

  const code = await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2.5', '--json',
  ], { home, adapters, now: NOW, ...io.sinks });

  assert.equal(code, 5);
  const result = JSON.parse(io.out());
  assert.equal(result.mode, 'confirm');
  assert.equal(result.requestId, null);
  assert.equal(result.hash, '0xrow-hash');
  assert.equal(result.outcome, 'unknown');
  assert.equal('error' in result, false);
  assert.equal(JSON.stringify(result).includes('raw'), false);
  assert.match(io.err(), /^unknown: /);

  const rows = readRows(home);
  assert.equal(rows.some((row) => row.type === 'failed'), false);
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  const folded = fold(rows, NOW, 'testnet');
  assert.equal(folded.stateOf.get(REQUEST_ID), 'open');
  assert.equal(folded.openRows.length, 1);
  assert.equal(spentToday(folded.byAsset, 'base', 'USDC'), 2_500_000n);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
  assert.equal(existsSync(pendingDir(home)), false);
});

test('a successful re-broadcast still exits 5 with outcome unknown and appends nothing', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '2.5',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xrow-hash',
    raw: '0xrow-raw',
  }));
  /** @type {unknown} */ let broadcastRaw = null;
  const adapters = fakeAdapters({
    status: 'unknown',
    base: { broadcast: async (raw) => { broadcastRaw = raw; } },
  });
  const io = captureIo();

  const code = await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2.5',
  ], { home, adapters, now: NOW, ...io.sinks });

  assert.equal(code, 5);
  assert.match(io.out(), /^sent\n/);
  assert.ok(io.out().includes('outcome: unknown'));
  assert.match(io.err(), /^unknown: /);
  assert.equal(broadcastRaw, '0xrow-raw');
  assert.equal(adapters.base.calls.broadcast, 1);
  assert.equal(adapters.base.calls.buildAndSign, 0);

  const rows = readRows(home);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type, 'signed');
  assert.equal(fold(rows, NOW, 'testnet').openRows.length, 1);
  assert.equal(existsSync(pendingDir(home)), false);
});

test('resolve appends a settled row before guards, so the daily limit sees it', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, LIMITED_POLICY);
  const adapters = fakeAdapters();
  const row = signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '1.5',
    to: ROW_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xresolved',
    raw: '0xraw',
  });
  appendRow(home, row);

  await assert.rejects(
    requestSend({
      cluster: 'testnet',
      home, network: 'base', asset: 'USDC', to: OTHER_BASE_TO, amount: '1', adapters, now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof PolicyDenied);
      assert.equal(error.reason, 'daily-limit');
      return true;
    },
  );

  const rows = readRows(home);
  assert.equal(rows.length, 2);
  const resolution = rows[1];
  assert.ok(resolution);
  assert.equal(resolution.type, 'settled');
  assert.equal(resolution.ref, REQUEST_ID);
  assert.equal(resolution.hash, '0xresolved');
  assert.equal(resolution.ts, NOW.toISOString());
  assert.match(resolution.id, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.equal(adapters.base.calls.statusOf, 1);
  assert.equal(existsSync(pendingDir(home)), false);
  assert.equal(existsSync(lockPath(home)), false);
});

test('resolve appends one failed row for a reverted send and is idempotent', async () => {
  const home = tempHome();
  const adapters = fakeAdapters({ status: 'failed' });
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '0.5',
    to: SOL_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sol-failed-hash',
    raw: 'failed-raw',
  }));

  await resolve(home, adapters, NOW, 'testnet');
  const rows = readRows(home);
  assert.equal(rows.length, 2);
  const resolution = rows[1];
  assert.ok(resolution);
  assert.equal(resolution.type, 'failed');
  assert.equal(resolution.error, 'reverted');
  assert.equal(resolution.ref, REQUEST_ID);
  assert.equal(resolution.ts, NOW.toISOString());
  assert.match(resolution.id, /^[0-9A-HJKMNP-TV-Z]{26}$/);

  await resolve(home, adapters, NOW, 'testnet');
  assert.equal(readRows(home).length, 2);
  assert.equal(adapters.solana.calls.statusOf, 1);
  assert.equal(existsSync(lockPath(home)), false);
});

test('resolve expires a Solana send only after its blockhash window', async () => {
  const home = tempHome();
  const adapters = fakeAdapters({ status: 'unknown' });
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'SOL',
    amount: '0.1',
    to: SOL_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sol-open-hash',
    raw: 'open-raw',
  }));

  await resolve(home, adapters, new Date(NOW.getTime() + 89_000), 'testnet');
  assert.equal(readRows(home).length, 1);

  await resolve(home, adapters, new Date(NOW.getTime() + 90_000), 'testnet');
  const rows = readRows(home);
  assert.equal(rows.length, 2);
  const resolution = rows[1];
  assert.ok(resolution);
  assert.equal(resolution.type, 'expired');
  assert.equal(resolution.reason, 'blockhash-expired');
  assert.equal(resolution.ref, REQUEST_ID);
  assert.equal(adapters.solana.calls.statusOf, 2);
});

test('resolve reports settled for a Solana send past the blockhash window when statusOf is settled', async () => {
  const home = tempHome();
  const adapters = fakeAdapters({ status: 'settled' });
  const later = new Date(NOW.getTime() + 100_000);
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'SOL',
    amount: '0.1',
    to: SOL_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sol-settled-hash',
    raw: 'settled-raw',
  }));

  await resolve(home, adapters, later, 'testnet');
  const rows = readRows(home);
  assert.equal(rows.length, 2);
  const resolution = rows[1];
  assert.ok(resolution);
  assert.equal(resolution.type, 'settled');
  assert.equal(resolution.hash, 'sol-settled-hash');
  assert.equal(resolution.ref, REQUEST_ID);
  assert.equal(resolution.ts, later.toISOString());
  assert.equal(adapters.solana.calls.statusOf, 1);
});

test('resolve leaves a Base send open on an unknown status', async () => {
  const home = tempHome();
  const adapters = fakeAdapters({ status: 'unknown' });
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '1',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: 'base-open-hash',
    raw: 'open-raw',
  }));

  await resolve(home, adapters, new Date(NOW.getTime() + 10 * 90_000), 'testnet');
  assert.equal(readRows(home).length, 1);
  assert.equal(adapters.base.calls.statusOf, 1);
});

test('requestSend refuses auto mode directly and writes no pending file', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters();

  await assert.rejects(
    requestSend({ cluster: 'testnet', home, network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.match(error.message, /requires confirm or allowlist mode/);
      return true;
    },
  );
  assert.equal(existsSync(pendingDir(home)), false);
  assert.equal(adapters.solana.calls.estimateFee, 0);
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.solana.calls.broadcast, 0);
});

test('a missing key is a usage error naming the network and path, never the key', async () => {
  const home = tempHome();
  writePolicy(home, OPEN_POLICY);

  await assert.rejects(
    requestSend({
      cluster: 'testnet',
      home, network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1', adapters: fakeAdapters(), now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.match(error.message, /solana/);
      assert.ok(error.message.includes(keyPath(home, 'testnet', 'solana')));
      assert.equal(error.message.includes(SOLANA_KEY), false);
      return true;
    },
  );
  assert.equal(existsSync(pendingDir(home)), false);
});

test('an unknown asset is a usage error naming the network and the symbol', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);

  await assert.rejects(
    requestSend({
      cluster: 'testnet',
      home, network: 'base', asset: 'DOGE', to: BASE_TO, amount: '1', adapters: fakeAdapters(), now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.match(error.message, /base/);
      assert.match(error.message, /DOGE/);
      assert.deepEqual(error.detail, { network: 'base', asset: 'DOGE' });
      return true;
    },
  );
  assert.equal(existsSync(pendingDir(home)), false);
});

test('dispatch send prints the exact confirm block and exits 11', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const io = captureIo();

  const code = await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 11);
  assert.equal(io.err(), '');
  const pending = onlyPending(home);
  assert.equal(io.out(), [
    'approval required',
    'cluster: testnet',
    `request: ${pending.id}`,
    'network: solana (devnet)',
    'asset:   USDC',
    `to:      ${SOL_TO}`,
    'amount:  1.25',
    'fee est: 0.000005 SOL (not counted against the limit)',
    `expires: ${pending.expiresAt} (15 minutes)`,
    'nothing was signed.',
    '',
    `code:    ${pending.code}`,
    'ask the human to reply with that code, then run:',
    `  agent-pocket-money approve ${pending.id} --code ${pending.code}`,
    '',
  ].join('\n'));
  assert.equal(existsSync(lockPath(home)), false);
});

test('the printed code is a bare uppercase token on its own line', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const io = captureIo();

  assert.equal(await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  }), 11);

  const pending = onlyPending(home);
  const codeLine = io.out().match(/^code:    (\S+)$/m)?.[1];
  assert.equal(codeLine, pending.code);
  assert.match(codeLine ?? '', /^[0-9A-HJKMNP-TV-Z]{6}$/);
  assert.match(
    io.out(),
    new RegExp(`^  agent-pocket-money approve ${pending.id} --code ${pending.code}$`, 'm'),
  );
});

test('dispatch send --json prints one result object and no stderr', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const io = captureIo();

  const code = await dispatch([...SEND_ARGS, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 11);
  assert.equal(io.err(), '');
  assert.equal(io.out().trim().split('\n').length, 1);
  const result = JSON.parse(io.out());
  assert.deepEqual(Object.keys(result).sort(), [
    'amount', 'asset', 'cluster', 'code', 'expiresAt', 'fee', 'feeAsset', 'hash', 'mode', 'network',
    'outcome', 'requestId',
  ]);
  assert.equal(result.cluster, 'testnet');
  assert.equal(result.mode, 'confirm');
  assert.equal(result.hash, null);
  assert.equal(result.outcome, null);
  assert.equal(result.network, 'solana');
  assert.equal(result.asset, 'USDC');
  assert.equal(result.amount, '1.25');
  assert.equal(result.fee, '0.000005');
  assert.equal(result.feeAsset, 'SOL');
  assert.match(result.requestId, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  const pending = onlyPending(home);
  assert.equal(result.requestId, pending.id);
  assert.equal(result.expiresAt, pending.expiresAt);
  assert.equal(result.code, pending.code);
  assert.match(result.code, /^[0-9A-HJKMNP-TV-Z]{6}$/);
  assert.equal('error' in result, false);
});

test('dispatch send for an approved request prints exactly the single sentence', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const first = captureIo();
  assert.equal(await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: NOW, ...first.sinks,
  }), 11);
  const pending = onlyPending(home);
  approvePending(home, pending.id, NOW);

  const second = captureIo();
  const code = await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: LATER, ...second.sinks,
  });

  assert.equal(code, 11);
  assert.equal(second.out(), `already approved; run send --request ${pending.id}\n`);
  assert.equal(second.err(), '');
  assert.equal(listPending(home).length, 1);
});

test('dispatch send in auto mode signs and broadcasts, and an unknown request is 12', async () => {
  const autoHome = tempHome();
  seedKeys(autoHome);
  writePolicy(autoHome, AUTO_POLICY);
  const autoAdapters = fakeAdapters();
  const autoIo = captureIo();

  const autoCode = await dispatch(SEND_ARGS, {
    home: autoHome, adapters: autoAdapters, now: NOW, ...autoIo.sinks,
  });
  assert.equal(autoCode, 0);
  assert.match(autoIo.out(), /^sent\n/);
  assert.equal(autoIo.err(), '');
  assert.equal(existsSync(pendingDir(autoHome)), false);
  assert.equal(autoAdapters.solana.calls.buildAndSign, 1);
  assert.equal(autoAdapters.solana.calls.broadcast, 1);
  const autoSigned = readRows(autoHome).find((row) => row.type === 'signed');
  assert.ok(autoSigned);
  assert.equal(autoSigned.cluster, 'testnet');

  const requestHome = tempHome();
  seedKeys(requestHome);
  writePolicy(requestHome, OPEN_POLICY);
  const requestIo = captureIo();
  const requestCode = await dispatch(['send', '--request', REQUEST_ID], {
    home: requestHome, adapters: fakeAdapters(), now: NOW, ...requestIo.sinks,
  });
  assert.equal(requestCode, 12);
  assert.equal(requestIo.out(), '');
  assert.equal(requestIo.err().includes(REQUEST_ID), true);
  assert.equal(existsSync(pendingDir(requestHome)), false);
});

test('a closed policy stays a generic envelope, not a send result object', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, CLOSED_POLICY);

  const human = captureIo();
  const humanCode = await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: NOW, ...human.sinks,
  });
  assert.equal(humanCode, 3);
  assert.equal(human.out(), '');
  assert.match(human.err(), /^denied: /);

  const json = captureIo();
  const jsonCode = await dispatch([...SEND_ARGS, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...json.sinks,
  });
  assert.equal(jsonCode, 3);
  const envelope = JSON.parse(json.out());
  assert.equal(envelope.error.code, 3);
  assert.equal(envelope.error.reason, 'per-send-limit');
  assert.equal('mode' in envelope, false);
  assert.equal('hash' in envelope, false);
  assert.match(json.err(), /^denied: /);
  assert.equal(existsSync(pendingDir(home)), false);
});

test('dispatch re-broadcast exits 5 with the sent block and the row hash in JSON', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  appendRow(home, signedRow({
    id: REQUEST_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '2.5',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xrow-hash',
    raw: '0xrow-raw',
  }));
  const json = captureIo();

  const code = await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2.5', '--json',
  ], { home, adapters: fakeAdapters({ status: 'unknown' }), now: NOW, ...json.sinks });

  assert.equal(code, 5);
  assert.match(json.err(), /^unknown: /);
  const result = JSON.parse(json.out());
  assert.equal(result.mode, 'confirm');
  assert.equal(result.status, undefined);
  assert.equal(result.hash, '0xrow-hash');
  assert.equal(result.outcome, 'unknown');
  assert.equal(result.requestId, null);
  assert.equal(result.network, 'base');
  assert.equal(result.asset, 'USDC');
  assert.equal(result.fee, '0.0001');
  assert.equal(result.feeAsset, 'ETH');
  assert.equal(existsSync(pendingDir(home)), false);
});

/** @param {string} home @returns {import('../../src/ledger/pending.mjs').PendingRequest} */
function onlyPending(home) {
  const rows = listPending(home);
  assert.equal(rows.length, 1);
  return /** @type {import('../../src/ledger/pending.mjs').PendingRequest} */ (rows[0]);
}

/** @param {string} home @returns {string} */
function readPendingId(home) {
  return onlyPending(home).id;
}
