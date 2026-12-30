import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, spentToday } from '../../src/ledger/fold.mjs';
import { approvePending, createPending } from '../../src/ledger/pending.mjs';
import { revokedRow, signedRow } from '../../src/ledger/schema.mjs';
import { executeSend } from '../../src/ops/send-execute.mjs';
import {
  ApprovalUnusable,
  ChainError,
  InsufficientFunds,
  OpenRows,
  PolicyDenied,
  Reverted,
  UnknownOutcome,
  UsageError,
} from '../../src/shared/errors.mjs';
import { newUlid } from '../../src/shared/id.mjs';
import { clusterKeyPath, keyPath, ledgerPath, lockPath, pendingPath, policyPath } from '../../src/shared/paths.mjs';
import { setSleep } from '../../src/shared/sleep.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

setSleep(async () => {});

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const TTL_MS = 15 * 60 * 1000;
const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
const BASE_TO = '0xabcdef0123456789abcdef0123456789abcdef01';
const OTHER_BASE_TO = `0x${'22'.repeat(20)}`;
const THIRD_BASE_TO = `0x${'33'.repeat(20)}`;
const REQUEST_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ROW_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const UNKNOWN_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-execute-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** @param {string} home */
function seedKeys(home) {
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), SOLANA_KEY);
  writeKeyFile(clusterKeyPath(home, 'testnet', 'base'), BASE_KEY);
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writePolicy(home, policy) {
  const path = policyPath(home);
  if (existsSync(path)) chmodSync(path, 0o644);
  writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`);
  chmodSync(path, 0o444);
}

const OPEN_POLICY = {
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

const AUTO_POLICY = { ...OPEN_POLICY, mode: 'auto' };

/**
 * @param {{ solana?: Partial<import('../helpers/fake-adapter.mjs').FakeOptions>,
 *   base?: Partial<import('../helpers/fake-adapter.mjs').FakeOptions> }} [options]
 */
function fakeAdapters(options = {}) {
  return {
    solana: makeFakeAdapter({
      network: 'solana', balances: { SOL: '1', USDC: '100' }, ...options.solana,
    }),
    base: makeFakeAdapter({
      network: 'base', balances: { ETH: '1', USDC: '100' }, ...options.base,
    }),
  };
}

/**
 * @param {string} home
 * @param {{ id?: string, network?: 'solana' | 'base', asset?: 'SOL' | 'ETH' | 'USDC',
 *   to?: string, amount?: string, feeEstimate?: string,
 *   feeAsset?: 'SOL' | 'ETH' | 'USDC', policyMode?: 'auto' | 'confirm',
 *   cluster?: import('../../src/net/cluster.mjs').Cluster,
 *   approve?: boolean }} [options]
 */
function createApproved(home, options = {}) {
  const id = options.id ?? newUlid(NOW);
  const pending = createPending(home, {
    id,
    now: NOW,
    intent: {
      cluster: options.cluster ?? 'testnet',
      network: options.network ?? 'base',
      asset: options.asset ?? 'USDC',
      to: options.to ?? BASE_TO,
      amount: options.amount ?? '1.25',
    },
    feeEstimate: options.feeEstimate ?? '0.0001',
    feeAsset: options.feeAsset ?? 'ETH',
    policyMode: options.policyMode ?? 'confirm',
  });
  if (options.approve !== false) approvePending(home, id, NOW);
  return pending;
}

/** @param {string} home @param {Record<string, any>} fields */
function seedSigned(home, fields) {
  appendRow(home, signedRow({
    id: fields.id,
    ts: fields.ts ?? NOW.toISOString(),
    cluster: fields.cluster ?? 'testnet',
    network: fields.network ?? 'base',
    asset: fields.asset ?? 'USDC',
    amount: fields.amount ?? '1.25',
    to: fields.to ?? BASE_TO,
    fee: fields.fee ?? '0.0001',
    feeAsset: fields.feeAsset ?? 'ETH',
    hash: fields.hash ?? '0xrow-hash',
    raw: fields.raw ?? 'row-raw',
    ...(fields.approvalId === undefined ? {} : { approvalId: fields.approvalId }),
  }));
}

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

test('executeSend signs, records approvalId before broadcast, deletes pending and reports settled', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  let sawSignedRow = false;
  let sawPendingGone = false;
  let rowsAtBroadcast = 0;
  const adapters = fakeAdapters({
    base: {
      status: 'settled',
      broadcast: async () => {
        const rows = readRows(home);
        rowsAtBroadcast = rows.length;
        sawSignedRow = rows.some((row) => row.type === 'signed' && row.approvalId === pending.id);
        sawPendingGone = !existsSync(pendingPath(home, pending.id));
      },
    },
  });

  const result = await executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW });

  assert.equal(sawSignedRow, true);
  assert.equal(sawPendingGone, true);
  assert.equal(rowsAtBroadcast, 1);
  assert.equal(result.mode, 'confirm');
  assert.equal(result.requestId, pending.id);
  assert.equal(result.outcome, 'settled');
  assert.equal(result.network, 'base');
  assert.equal(result.asset, 'USDC');
  assert.equal(result.amount, '1.25');
  assert.equal(result.fee, '0.0001');
  assert.equal(result.feeAsset, 'ETH');
  assert.equal(typeof result.hash, 'string');
  assert.equal(Object.hasOwn(result, 'raw'), false);

  assert.equal(existsSync(pendingPath(home, pending.id)), false);
  const rows = readRows(home);
  assert.equal(rows.length, 2);
  const signed = rows[0];
  assert.equal(signed.type, 'signed');
  assert.equal(signed.approvalId, pending.id);
  assert.equal(signed.hash, result.hash);
  const resolution = rows[1];
  assert.equal(resolution.type, 'settled');
  assert.equal(resolution.ref, signed.id);
  assert.equal(adapters.base.calls.buildAndSign, 1);
  assert.equal(adapters.base.calls.broadcast, 1);
  assert.equal(adapters.base.calls.preflight, 1);
  assert.equal(existsSync(lockPath(home)), false);
});

test('dispatch send --request prints the sent block and exits 0', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const io = captureIo();

  const code = await dispatch(['send', '--request', pending.id], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  const lines = io.out().split('\n');
  assert.equal(lines[0], 'sent');
  assert.ok(lines.some((line) => line.startsWith('hash:')));
  assert.ok(lines.includes('network: base (sepolia)'));
  assert.ok(lines.includes('outcome: settled'));
  assert.equal(io.out().includes('nothing was signed'), false);
});

test('send --request refuses a request from the other cluster before any key or chain call', async () => {
  const home = tempHome();
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home, { cluster: 'mainnet' });
  seedSigned(home, { id: ROW_ID, hash: '0xexisting-hash', raw: 'existing-raw' });
  const adapters = fakeAdapters();
  const before = readFileSync(ledgerPath(home));
  const pendingBefore = readFileSync(pendingPath(home, pending.id));
  const io = captureIo();

  const code = await dispatch(['send', '--request', pending.id], {
    home, adapters, now: NOW, ...io.sinks,
  });

  assert.equal(code, 12);
  assert.equal(io.out(), '');
  assert.match(io.err(), /mainnet/);
  assert.match(io.err(), /testnet/);
  assert.match(io.err(), /nothing was signed/);
  assert.ok(io.err().includes(`approval-unusable: request ${pending.id} belongs to mainnet, not testnet; nothing was signed`));
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
  assert.deepEqual(readFileSync(pendingPath(home, pending.id)), pendingBefore);
  assert.equal(adapters.solana.calls.statusOf, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.solana.calls.broadcast, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(existsSync(lockPath(home)), false);
});

test('send --request refuses a consumed row from the other cluster before resolve or replay', async () => {
  const home = tempHome();
  createApproved(home, { id: REQUEST_ID, cluster: 'mainnet' });
  seedSigned(home, {
    id: ROW_ID, approvalId: REQUEST_ID, cluster: 'mainnet',
    hash: '0xexisting-hash', raw: 'existing-raw',
  });
  seedSigned(home, {
    id: '01ARZ3NDEKTSV4RRFFQ69G5FAX', cluster: 'testnet',
    hash: '0xother-hash', raw: 'other-raw',
  });
  const adapters = fakeAdapters();
  const before = readFileSync(ledgerPath(home));

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: REQUEST_ID, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(error.reason, 'approval-unusable');
      assert.equal(exitCodeFor(error), 12);
      assert.match(error.message, /mainnet/);
      assert.match(error.message, /testnet/);
      assert.match(error.message, /nothing was signed/);
      assert.equal(error.detail.id, REQUEST_ID);
      assert.equal(error.detail.cause, 'cluster-mismatch');
      assert.equal(error.detail.requestCluster, 'mainnet');
      assert.equal(error.detail.activeCluster, 'testnet');
      return true;
    },
  );
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
  assert.equal(adapters.solana.calls.statusOf, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(existsSync(pendingPath(home, REQUEST_ID)), true);
  assert.equal(existsSync(lockPath(home)), false);
});

test('executeSend on a mainnet pending uses the mainnet cluster for keys, intent and ledger', async () => {
  const home = tempHome();
  writeKeyFile(clusterKeyPath(home, 'mainnet', 'base'), BASE_KEY);
  writePolicy(home, { ...OPEN_POLICY, cluster: 'mainnet' });
  const pending = createApproved(home, { cluster: 'mainnet' });
  const adapters = fakeAdapters();

  const result = await executeSend({
    cluster: 'mainnet', home, id: pending.id, adapters, now: NOW,
  });

  assert.equal(result.cluster, 'mainnet');
  assert.equal(result.outcome, 'settled');
  const signed = readRows(home).find((row) => row.type === 'signed');
  assert.ok(signed);
  assert.equal(signed.cluster, 'mainnet');
  assert.equal(signed.approvalId, pending.id);
  assert.equal(adapters.base.calls.buildAndSign, 1);
  assert.equal(existsSync(pendingPath(home, pending.id)), false);
});

test('dispatch send --request --json prints one result object and exits 0', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const io = captureIo();

  const code = await dispatch(['send', '--request', pending.id, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  assert.equal(io.out().trim().split('\n').length, 1);
  const result = JSON.parse(io.out());
  assert.deepEqual(Object.keys(result).sort(), [
    'amount', 'asset', 'cluster', 'fee', 'feeAsset', 'hash', 'mode', 'network', 'outcome', 'requestId',
  ]);
  assert.equal(result.cluster, 'testnet');
  assert.equal(result.mode, 'confirm');
  assert.equal(result.requestId, pending.id);
  assert.equal(result.outcome, 'settled');
  assert.equal(result.network, 'base');
  assert.equal(result.asset, 'USDC');
  assert.equal(result.amount, '1.25');
  assert.equal(result.fee, '0.0001');
  assert.equal(result.feeAsset, 'ETH');
  assert.equal(typeof result.hash, 'string');
  assert.equal('expiresAt' in result, false);
  assert.equal('raw' in result, false);
});

test('dispatch send --request prints a sent block and exits 5 or 9 for a chain outcome', async () => {
  const unknownHome = tempHome();
  seedKeys(unknownHome);
  writePolicy(unknownHome, OPEN_POLICY);
  const unknownPending = createApproved(unknownHome);
  const unknownIo = captureIo();

  const unknownCode = await dispatch(['send', '--request', unknownPending.id], {
    home: unknownHome,
    adapters: fakeAdapters({ base: { status: 'unknown' } }),
    now: NOW,
    ...unknownIo.sinks,
  });
  assert.equal(unknownCode, 5);
  assert.match(unknownIo.err(), /^unknown: /);
  assert.match(unknownIo.out(), /^sent\n/);
  assert.ok(unknownIo.out().includes('outcome: unknown'));

  const failedHome = tempHome();
  seedKeys(failedHome);
  writePolicy(failedHome, OPEN_POLICY);
  const failedPending = createApproved(failedHome);
  const failedIo = captureIo();

  const failedCode = await dispatch(['send', '--request', failedPending.id], {
    home: failedHome,
    adapters: fakeAdapters({ base: { status: 'failed' } }),
    now: NOW,
    ...failedIo.sinks,
  });
  assert.equal(failedCode, 9);
  assert.match(failedIo.err(), /^reverted: /);
  assert.match(failedIo.out(), /^sent\n/);
  assert.ok(failedIo.out().includes('outcome: failed'));
});

test('crash replay re-broadcasts the existing raw, deletes pending and adds no second signed row', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home, { id: REQUEST_ID });
  seedSigned(home, {
    id: ROW_ID, approvalId: REQUEST_ID, hash: '0xexisting-hash', raw: 'existing-raw',
  });
  let broadcastRaw = null;
  const adapters = fakeAdapters({
    base: {
      statuses: ['unknown', 'settled'],
      broadcast: async (raw) => { broadcastRaw = raw; },
    },
  });

  const result = await executeSend({ cluster: 'testnet', home, id: REQUEST_ID, adapters, now: NOW });

  assert.equal(broadcastRaw, 'existing-raw');
  assert.equal(result.outcome, 'settled');
  assert.equal(result.hash, '0xexisting-hash');
  assert.equal(result.requestId, REQUEST_ID);
  assert.equal(existsSync(pendingPath(home, REQUEST_ID)), false);
  const rows = readRows(home);
  const signedRows = rows.filter((row) => row.type === 'signed');
  assert.equal(signedRows.length, 1);
  assert.equal(signedRows[0].id, ROW_ID);
  assert.ok(rows.some((row) => row.type === 'settled' && row.ref === ROW_ID));
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.addressOf, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
  assert.equal(existsSync(lockPath(home)), false);
});

test('crash replay with an unknown status exits 5 and leaves the signed row open', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  createApproved(home, { id: REQUEST_ID });
  seedSigned(home, {
    id: ROW_ID, approvalId: REQUEST_ID, hash: '0xexisting-hash', raw: 'existing-raw',
  });
  const adapters = fakeAdapters({ base: { status: 'unknown' } });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: REQUEST_ID, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(exitCodeFor(error), 5);
      assert.equal(error.detail.hash, '0xexisting-hash');
      const result = /** @type {{ requestId: string, outcome: string, hash: string }} */ (error.detail.result);
      assert.equal(result.requestId, REQUEST_ID);
      assert.equal(result.outcome, 'unknown');
      assert.equal(result.hash, '0xexisting-hash');
      assert.equal(Object.hasOwn(error.detail, 'raw'), false);
      assert.equal(Object.hasOwn(result, 'raw'), false);
      return true;
    },
  );

  assert.equal(existsSync(pendingPath(home, REQUEST_ID)), false);
  const rows = readRows(home);
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  assert.equal(rows.some((row) => row.type === 'settled' || row.type === 'failed'), false);
  assert.equal(fold(rows, NOW, 'testnet').openRows.length, 1);
  assert.equal(adapters.base.calls.statusOf, 4);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
});

test('crash replay with a definitive broadcast error is unknown 5 and leaves the row open (R37)', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  createApproved(home, { id: REQUEST_ID });
  seedSigned(home, {
    id: ROW_ID, approvalId: REQUEST_ID, hash: '0xexisting-hash', raw: 'existing-raw',
  });
  const adapters = fakeAdapters({
    base: {
      status: 'unknown',
      broadcast: async () => {
        throw new ChainError(
          'chain-error',
          'chain-error: the base node rejected the transaction',
          { network: 'base', method: 'broadcast', definitive: true },
        );
      },
    },
  });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: REQUEST_ID, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(exitCodeFor(error), 5);
      assert.equal(error.detail.hash, '0xexisting-hash');
      const result = /** @type {{ requestId: string, outcome: string, hash: string }} */ (error.detail.result);
      assert.equal(result.requestId, REQUEST_ID);
      assert.equal(result.outcome, 'unknown');
      assert.equal(result.hash, '0xexisting-hash');
      return true;
    },
  );

  assert.equal(existsSync(pendingPath(home, REQUEST_ID)), false);
  const rows = readRows(home);
  assert.equal(rows.some((row) => row.type === 'failed'), false);
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  const folded = fold(rows, NOW, 'testnet');
  assert.equal(folded.stateOf.get(ROW_ID), 'open');
  assert.equal(folded.openRows.length, 1);
  assert.equal(spentToday(folded.byAsset, 'base', 'USDC'), 1_250_000n);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
});

test('missing approvedAt is 12 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home, { approve: false });
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      assert.match(error.message, /not approved/i);
      assert.equal(error.detail.cause, 'not-approved');
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(existsSync(pendingPath(home, pending.id)), true);
});

test('a mode change after approval is 12 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      assert.equal(error.detail.cause, 'mode-changed');
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(existsSync(pendingPath(home, pending.id)), true);
});

test('an expired request is 12 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const adapters = fakeAdapters();
  const later = new Date(NOW.getTime() + TTL_MS + 1000);

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: later }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      assert.equal(error.detail.cause, 'expired');
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
});

test('an unknown id with no ledger row and no file is 12', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: UNKNOWN_ID, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      assert.equal(error.detail.cause, 'unknown');
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
});

test('a fee strictly above 2x the pending estimate is 12; exactly 2x proceeds', async () => {
  const highHome = tempHome();
  seedKeys(highHome);
  writePolicy(highHome, OPEN_POLICY);
  const highPending = createApproved(highHome, { amount: '1', feeEstimate: '0.0001' });
  const highAdapters = fakeAdapters({ base: { fees: { ETH: '0.000201' } } });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home: highHome, id: highPending.id, adapters: highAdapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      assert.equal(error.detail.cause, 'fee-jumped');
      return true;
    },
  );
  assert.equal(highAdapters.base.calls.buildAndSign, 0);
  assert.equal(highAdapters.base.calls.broadcast, 0);
  assert.equal(existsSync(pendingPath(highHome, highPending.id)), true);

  const exactHome = tempHome();
  seedKeys(exactHome);
  writePolicy(exactHome, OPEN_POLICY);
  const exactPending = createApproved(exactHome, { amount: '1', feeEstimate: '0.0001' });
  const exactAdapters = fakeAdapters({ base: { fees: { ETH: '0.0002' } } });

  const result = await executeSend({
    cluster: 'testnet',
    home: exactHome, id: exactPending.id, adapters: exactAdapters, now: NOW,
  });
  assert.equal(result.outcome, 'settled');
  assert.equal(result.fee, '0.0002');
  const signed = readRows(exactHome).find((row) => row.type === 'signed');
  assert.ok(signed);
  assert.equal(signed.fee, '0.0002');
  assert.equal(signed.cluster, 'testnet');
});

test('a guard denial after approval answers 3, 4 or 6 and never 12', async () => {
  const perSendHome = tempHome();
  seedKeys(perSendHome);
  writePolicy(perSendHome, OPEN_POLICY);
  const perSendPending = createApproved(perSendHome, { amount: '5' });
  writePolicy(perSendHome, {
    ...OPEN_POLICY,
    base: { ...OPEN_POLICY.base, USDC: { maxPerSend: '1', maxPerDay: '100' } },
  });
  await assert.rejects(
    executeSend({ cluster: 'testnet', home: perSendHome, id: perSendPending.id, adapters: fakeAdapters(), now: NOW }),
    (error) => {
      assert.ok(error instanceof PolicyDenied);
      assert.equal(error.reason, 'per-send-limit');
      assert.equal(exitCodeFor(error), 3);
      assert.equal(error instanceof ApprovalUnusable, false);
      return true;
    },
  );

  const dailyHome = tempHome();
  seedKeys(dailyHome);
  writePolicy(dailyHome, OPEN_POLICY);
  const dailyPending = createApproved(dailyHome, { amount: '3' });
  writePolicy(dailyHome, {
    ...OPEN_POLICY,
    base: { ...OPEN_POLICY.base, USDC: { maxPerSend: '10', maxPerDay: '2' } },
  });
  await assert.rejects(
    executeSend({ cluster: 'testnet', home: dailyHome, id: dailyPending.id, adapters: fakeAdapters(), now: NOW }),
    (error) => {
      assert.ok(error instanceof PolicyDenied);
      assert.equal(error.reason, 'daily-limit');
      assert.equal(exitCodeFor(error), 4);
      assert.equal(error instanceof ApprovalUnusable, false);
      return true;
    },
  );

  const fundsHome = tempHome();
  seedKeys(fundsHome);
  writePolicy(fundsHome, OPEN_POLICY);
  const fundsPending = createApproved(fundsHome, { amount: '1' });
  const fundsAdapters = fakeAdapters({ base: { balances: { ETH: '0', USDC: '100' } } });
  await assert.rejects(
    executeSend({ cluster: 'testnet', home: fundsHome, id: fundsPending.id, adapters: fundsAdapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof InsufficientFunds);
      assert.equal(exitCodeFor(error), 6);
      assert.equal(error instanceof ApprovalUnusable, false);
      return true;
    },
  );
  assert.equal(fundsAdapters.base.calls.buildAndSign, 0);
  assert.equal(fundsAdapters.base.calls.broadcast, 0);
});

test('an edited intentHash is 12 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const path = pendingPath(home, pending.id);
  const body = JSON.parse(readFileSync(path, 'utf8'));
  body.to = OTHER_BASE_TO;
  writeFileSync(path, `${JSON.stringify(body)}\n`);
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      assert.equal(error.detail.cause, 'hash-mismatch');
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
});

test('malformed pending terms are unusable 12, never usage 2', async () => {
  const amountHome = tempHome();
  seedKeys(amountHome);
  writePolicy(amountHome, OPEN_POLICY);
  const amountPending = createApproved(amountHome);
  const amountPath = pendingPath(amountHome, amountPending.id);
  const amountBody = JSON.parse(readFileSync(amountPath, 'utf8'));
  amountBody.amount = 'abc';
  writeFileSync(amountPath, `${JSON.stringify(amountBody)}\n`);
  const amountText = readFileSync(amountPath, 'utf8');
  const amountAdapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home: amountHome, id: amountPending.id, adapters: amountAdapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(error.reason, 'approval-unusable');
      assert.equal(error.detail.cause, 'malformed');
      assert.equal(exitCodeFor(error), 12);
      return true;
    },
  );
  assert.equal(readFileSync(amountPath, 'utf8'), amountText);
  assert.equal(amountAdapters.base.calls.buildAndSign, 0);
  assert.equal(amountAdapters.base.calls.broadcast, 0);

  const dispatchIo = captureIo();
  const dispatchCode = await dispatch(['send', '--request', amountPending.id], {
    home: amountHome, adapters: fakeAdapters(), now: NOW, ...dispatchIo.sinks,
  });
  assert.equal(dispatchCode, 12);
  assert.equal(dispatchIo.out(), '');
  assert.ok(dispatchIo.err().includes(amountPending.id));

  const feeHome = tempHome();
  seedKeys(feeHome);
  writePolicy(feeHome, OPEN_POLICY);
  const feePending = createApproved(feeHome);
  const feePath = pendingPath(feeHome, feePending.id);
  const feeBody = JSON.parse(readFileSync(feePath, 'utf8'));
  feeBody.feeEstimate = 'oops';
  writeFileSync(feePath, `${JSON.stringify(feeBody)}\n`);
  const feeText = readFileSync(feePath, 'utf8');
  const feeAdapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home: feeHome, id: feePending.id, adapters: feeAdapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(error.detail.cause, 'malformed');
      assert.equal(exitCodeFor(error), 12);
      return true;
    },
  );
  assert.equal(readFileSync(feePath, 'utf8'), feeText);
  assert.equal(feeAdapters.base.calls.buildAndSign, 0);
  assert.equal(feeAdapters.base.calls.broadcast, 0);

  const toHome = tempHome();
  seedKeys(toHome);
  writePolicy(toHome, OPEN_POLICY);
  const toPending = createApproved(toHome);
  const toPath = pendingPath(toHome, toPending.id);
  const toText = readFileSync(toPath, 'utf8');
  const toAdapters = fakeAdapters({
    base: {
      normalizeAddress: () => {
        throw new UsageError('usage', 'usage: bad address', {});
      },
    },
  });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home: toHome, id: toPending.id, adapters: toAdapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(error.detail.cause, 'malformed');
      assert.equal(exitCodeFor(error), 12);
      return true;
    },
  );
  assert.equal(readFileSync(toPath, 'utf8'), toText);
  assert.equal(toAdapters.base.calls.buildAndSign, 0);
  assert.equal(toAdapters.base.calls.broadcast, 0);
});

test('a supplied --network that disagrees with the file is 12', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, network: 'solana', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      assert.equal(error.detail.cause, 'network-mismatch');
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);

  const okAdapters = fakeAdapters();
  const result = await executeSend({
    cluster: 'testnet',
    home, id: pending.id, network: 'base', adapters: okAdapters, now: NOW,
  });
  assert.equal(result.outcome, 'settled');
});

test('three pre-existing open rows for the network is 7 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  seedSigned(home, { id: ROW_ID, to: OTHER_BASE_TO, amount: '1', hash: '0xone', raw: 'one' });
  seedSigned(home, { id: '01ARZ3NDEKTSV4RRFFQ69G5FAX', to: THIRD_BASE_TO, amount: '2', hash: '0xtwo', raw: 'two' });
  seedSigned(home, { id: '01ARZ3NDEKTSV4RRFFQ69G5FAY', to: BASE_TO, amount: '3', hash: '0xthree', raw: 'three' });
  const adapters = fakeAdapters({ base: { status: 'unknown' } });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof OpenRows);
      assert.equal(exitCodeFor(error), 7);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.preflight, 0);
  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 3);
  assert.equal(existsSync(pendingPath(home, pending.id)), true);
});

test('a preflight failure is ChainError 8 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const adapters = fakeAdapters({
    base: { preflight: async () => { throw new Error('rpc down'); } },
  });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ChainError);
      assert.equal(exitCodeFor(error), 8);
      assert.equal(JSON.stringify(error.detail).includes('rpc down'), false);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(readRows(home).length, 0);
  assert.equal(existsSync(pendingPath(home, pending.id)), true);
});

test('a missing key is UsageError 2 naming the network and path', async () => {
  const home = tempHome();
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home, { network: 'solana', asset: 'USDC', to: SOL_TO, feeAsset: 'SOL', feeEstimate: '0.000005' });
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(exitCodeFor(error), 2);
      assert.match(error.message, /solana/);
      assert.ok(error.message.includes(keyPath(home, 'testnet', 'solana')));
      assert.equal(error.message.includes(SOLANA_KEY), false);
      return true;
    },
  );
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.solana.calls.broadcast, 0);
});

test('a failed outcome appends a failed row and exits 9 with outcome failed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const adapters = fakeAdapters({ base: { status: 'failed' } });
  /** @type {import('../../src/ops/send-sign.mjs').SendResult | undefined} */
  let result;

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof Reverted);
      assert.equal(error.reason, 'reverted');
      assert.equal(exitCodeFor(error), 9);
      const failedResult = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(error.detail.hash, failedResult.hash);
      assert.equal(failedResult.outcome, 'failed');
      assert.equal(Object.hasOwn(error.detail, 'raw'), false);
      assert.equal(Object.hasOwn(failedResult, 'raw'), false);
      result = failedResult;
      return true;
    },
  );
  const rows = readRows(home);
  const signed = rows.find((row) => row.type === 'signed');
  assert.ok(signed);
  const failed = rows.find((row) => row.type === 'failed');
  assert.ok(failed);
  assert.equal(failed.ref, signed.id);
  assert.equal(failed.error, 'reverted');
  assert.ok(result);
  assert.equal(Object.hasOwn(result, 'raw'), false);
  assert.equal(existsSync(pendingPath(home, pending.id)), false);
});

test('an unknown outcome exits 5 and leaves the signed row open', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const adapters = fakeAdapters({ base: { status: 'unknown' } });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(exitCodeFor(error), 5);
      const unknownResult = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(unknownResult.outcome, 'unknown');
      assert.equal(typeof error.detail.hash, 'string');
      assert.equal(Object.hasOwn(error.detail, 'raw'), false);
      assert.equal(Object.hasOwn(unknownResult, 'raw'), false);
      return true;
    },
  );
  const rows = readRows(home);
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  assert.equal(rows.some((row) => row.type === 'settled' || row.type === 'failed'), false);
  assert.equal(fold(rows, NOW, 'testnet').openRows.length, 1);
  assert.equal(adapters.base.calls.statusOf, 3);
  assert.equal(existsSync(pendingPath(home, pending.id)), false);
});

test('a broadcast throw is an unknown outcome 5, not 8, and leaves the row open', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const pending = createApproved(home);
  const adapters = fakeAdapters({
    base: { broadcast: async () => { throw new Error('connection reset'); } },
  });

  await assert.rejects(
    executeSend({ cluster: 'testnet', home, id: pending.id, adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(error instanceof ChainError, false);
      assert.equal(exitCodeFor(error), 5);
      const unknownResult = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(unknownResult.outcome, 'unknown');
      assert.equal(error.message.includes('connection reset'), false);
      return true;
    },
  );
  const rows = readRows(home);
  const signed = rows.find((row) => row.type === 'signed');
  assert.ok(signed);
  assert.equal(fold(rows, NOW, 'testnet').openRows.length, 1);
  assert.equal(rows.some((row) => row.type === 'settled' || row.type === 'failed'), false);
  assert.equal(existsSync(pendingPath(home, pending.id)), false);
});

test('dispatch send --request for an unusable id is 12 with an envelope or silence', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const human = captureIo();

  const humanCode = await dispatch(['send', '--request', UNKNOWN_ID], {
    home, adapters: fakeAdapters(), now: NOW, ...human.sinks,
  });
  assert.equal(humanCode, 12);
  assert.equal(human.out(), '');
  assert.ok(human.err().length > 0);

  const json = captureIo();
  const jsonCode = await dispatch(['send', '--request', UNKNOWN_ID, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...json.sinks,
  });
  assert.equal(jsonCode, 12);
  const envelope = JSON.parse(json.out());
  assert.equal(envelope.error.code, 12);
  assert.equal(envelope.error.reason, 'approval-unusable');
  assert.equal('mode' in envelope, false);
  assert.equal('hash' in envelope, false);
  assert.ok(json.err().length > 0);
});

test('send --request refuses to replay a consumed row the human revoked', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  seedSigned(home, {
    id: ROW_ID, approvalId: REQUEST_ID, hash: '0xexisting-hash', raw: 'existing-raw',
  });
  appendRow(home, revokedRow({
    id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
    ts: `${DAY}T12:05:00.000Z`,
    ref: ROW_ID,
    reason: 'payee revoked by the human',
  }));
  const adapters = fakeAdapters();
  const before = readFileSync(ledgerPath(home));
  const io = captureIo();

  const code = await dispatch(['send', '--request', REQUEST_ID], {
    home, adapters, now: NOW, ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), new RegExp(`usage: request ${REQUEST_ID} is revoked`));
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
});
