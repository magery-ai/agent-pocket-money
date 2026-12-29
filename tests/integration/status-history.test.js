import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { renderHistoryHuman, renderStatusHuman } from '../../src/cli/render.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, spentToday } from '../../src/ledger/fold.mjs';
import { resolve } from '../../src/ledger/resolve.mjs';
import { failedRow, settledRow, signedRow } from '../../src/ledger/schema.mjs';
import { listHistory } from '../../src/ops/history.mjs';
import { recordedCluster, showStatus } from '../../src/ops/status.mjs';
import { parseAmount } from '../../src/shared/amount.mjs';
import { ChainError } from '../../src/shared/errors.mjs';
import { ledgerPath, lockPath } from '../../src/shared/paths.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const ID_C = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const ID_D = '01ARZ3NDEKTSV4RRFFQ69G5FAY';
const MISSING_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';
const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
const BASE_TO = `0x${'11'.repeat(20)}`;

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-status-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/**
 * Deterministic, offline adapters. `status` drives the chain answer; any
 * per-network override replaces one fake method.
 * @param {{ status?: 'settled' | 'failed' | 'unknown',
 *   solana?: Partial<import('../helpers/fake-adapter.mjs').FakeOptions>,
 *   base?: Partial<import('../helpers/fake-adapter.mjs').FakeOptions> }} [options]
 */
function fakeAdapters(options = {}) {
  return {
    solana: makeFakeAdapter({ network: 'solana', status: options.status, ...options.solana }),
    base: makeFakeAdapter({ network: 'base', status: options.status, ...options.base }),
  };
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
    amount: '1.25',
    to: SOL_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-a',
    raw: 'secret-raw-bytes',
    ...overrides,
  }));
}

test('status infers a signed row network, writes nothing and never resolves', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  const adapters = fakeAdapters({ status: 'settled' });
  const before = readFileSync(ledgerPath(home));
  const filesBefore = readdirSync(home, { recursive: true }).map(String).sort();
  const io = captureIo();

  const code = await dispatch(['status', 'sig-a'], {
    home, adapters, now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.out(), renderStatusHuman({ hash: 'sig-a', cluster: 'testnet', network: 'solana', outcome: 'settled' }));
  assert.equal(io.err(), '');
  assert.equal(adapters.solana.calls.statusOf, 1);
  assert.equal(adapters.base.calls.statusOf, 0);
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
  assert.deepEqual(readdirSync(home, { recursive: true }).map(String).sort(), filesBefore);
  assert.equal(existsSync(lockPath(home)), false);
  assert.equal(readRows(home).length, 1);
  assert.equal(readRows(home)[0].type, 'signed');
});

test('status infers a hash recorded only by a settled row through its ref', async () => {
  const home = tempHome();
  appendRow(home, signedFor({ hash: 'signed-hash' }));
  appendRow(home, settledRow({
    id: ID_B, ts: `${DAY}T08:00:04.000Z`, ref: ID_A, hash: 'settled-hash',
  }));
  const adapters = fakeAdapters({ status: 'settled' });

  assert.deepEqual(recordedCluster(home, 'settled-hash'), { network: 'solana', cluster: 'testnet' });

  const io = captureIo();
  const code = await dispatch(['status', 'settled-hash'], {
    home, adapters, now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.match(io.out(), /^cluster: testnet$/m);
  assert.match(io.out(), /^network: solana \(devnet\)$/m);
  assert.equal(adapters.solana.calls.statusOf, 1);
  assert.deepEqual(adapters.solana.log.statusOf[0], ['settled-hash']);
});

test('status requires --network for an unknown hash and calls no chain', async () => {
  const home = tempHome();
  const adapters = fakeAdapters({ status: 'settled' });
  const io = captureIo();

  const code = await dispatch(['status', 'not-in-ledger'], {
    home, adapters, now: NOW, ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /^usage: status needs --network when the hash is not in the ledger/);
  assert.equal(adapters.solana.calls.statusOf, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
});

test('status rejects a mismatched --network naming both chains and calls no chain', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  const adapters = fakeAdapters({ status: 'settled' });
  const io = captureIo();

  const code = await dispatch(['status', 'sig-a', '--network', 'base'], {
    home, adapters, now: NOW, ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /solana/);
  assert.match(io.err(), /base/);
  assert.equal(adapters.solana.calls.statusOf, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
});

test('status reports settled 0, failed 9 and unknown 5 on stdout in human and JSON', async () => {
  const outcomes = /** @type {const} */ ([
    ['settled', 0],
    ['failed', 9],
    ['unknown', 5],
  ]);

  for (const [outcome, expected] of outcomes) {
    const home = tempHome();
    appendRow(home, signedFor());
    const human = captureIo();
    const humanAdapters = fakeAdapters({ status: outcome });

    const humanCode = await dispatch(['status', 'sig-a'], {
      home, adapters: humanAdapters, now: NOW, ...human.sinks,
    });

    assert.equal(humanCode, expected);
    assert.equal(human.out(), renderStatusHuman({ hash: 'sig-a', cluster: 'testnet', network: 'solana', outcome }));
    assert.equal(human.err(), '');

    const json = captureIo();
    const jsonAdapters = fakeAdapters({ status: outcome });
    const jsonCode = await dispatch(['status', 'sig-a', '--json'], {
      home, adapters: jsonAdapters, now: NOW, ...json.sinks,
    });

    assert.equal(jsonCode, expected);
    assert.equal(json.out(), `${JSON.stringify({ hash: 'sig-a', cluster: 'testnet', network: 'solana', outcome })}\n`);
    assert.deepEqual(JSON.parse(json.out()), { hash: 'sig-a', cluster: 'testnet', network: 'solana', outcome });
    assert.equal(json.err(), '');
  }
});

test('a statusOf throw becomes a generic chain envelope 8 without SDK prose', async () => {
  const home = tempHome();
  appendRow(home, signedFor());

  const throwing = fakeAdapters({ solana: {
    statusOf: async () => { throw new Error('rpc boom: secret detail'); },
  } });
  const human = captureIo();
  const humanCode = await dispatch(['status', 'sig-a'], {
    home, adapters: throwing, now: NOW, ...human.sinks,
  });

  assert.equal(humanCode, 8);
  assert.equal(human.out(), '');
  assert.equal(human.err(), 'chain-error: the solana status call failed\n');

  const json = captureIo();
  const jsonCode = await dispatch(['status', 'sig-a', '--json'], {
    home, adapters: fakeAdapters({ solana: {
      statusOf: async () => { throw new Error('rpc boom: secret detail'); },
    } }), now: NOW, ...json.sinks,
  });

  assert.equal(jsonCode, 8);
  assert.deepEqual(JSON.parse(json.out()), {
    error: {
      code: 8,
      reason: 'chain-error',
      message: 'chain-error: the solana status call failed',
      detail: { network: 'solana', hash: 'sig-a' },
    },
  });
  assert.equal(json.out().includes('rpc boom'), false);
  assert.equal(json.err(), 'chain-error: the solana status call failed\n');

  const typed = new ChainError('chain-error', 'chain-error: node said no', { network: 'solana' });
  const passthrough = captureIo();
  const typedCode = await dispatch(['status', 'sig-a', '--json'], {
    home, adapters: fakeAdapters({ solana: { statusOf: async () => { throw typed; } } }),
    now: NOW, ...passthrough.sinks,
  });
  assert.equal(typedCode, 8);
  assert.equal(JSON.parse(passthrough.out()).error.message, 'chain-error: node said no');
});

test('showStatus is read-only and returns the chain answer', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  const adapters = fakeAdapters({ status: 'failed' });

  const view = await showStatus({ home, hash: 'sig-a', adapters });

  assert.deepEqual(view, { hash: 'sig-a', cluster: 'testnet', network: 'solana', outcome: 'failed' });
  assert.equal(readRows(home).length, 1);
  assert.equal(existsSync(lockPath(home)), false);
});

test('history lists every row oldest first and never leaks raw bytes', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  appendRow(home, settledRow({ id: ID_B, ts: `${DAY}T08:00:04.000Z`, ref: ID_A, hash: 'sig-a' }));
  appendRow(home, signedFor({
    id: ID_C, ts: `${DAY}T09:00:00.000Z`, network: 'base', asset: 'ETH',
    amount: '0.001', to: BASE_TO, fee: '0.0001', feeAsset: 'ETH', hash: 'sig-c', raw: 'another-secret',
  }));
  const adapters = fakeAdapters({ status: 'settled' });

  const view = listHistory({ home, cluster: 'testnet', now: NOW });
  assert.deepEqual(view.rows.map((row) => row.id), [ID_A, ID_B, ID_C]);
  assert.equal(view.rows.some((row) => 'raw' in row), false);

  const io = captureIo();
  const code = await dispatch(['history'], {
    home, adapters, now: NOW, ...io.sinks,
  });
  assert.equal(code, 0);
  assert.equal(io.out(), renderHistoryHuman({ rows: readRows(home) }));
  assert.equal(io.err(), '');
  assert.equal(io.out().includes('secret'), false);

  const json = captureIo();
  const jsonCode = await dispatch(['history', '--json'], {
    home, adapters, now: NOW, ...json.sinks,
  });
  assert.equal(jsonCode, 0);
  const payload = JSON.parse(json.out());
  assert.equal(payload.rows.length, 3);
  assert.equal(payload.rows.some((/** @type {Record<string, unknown>} */ row) => 'raw' in row), false);
  assert.equal(json.out().includes('secret'), false);
  assert.equal(json.err(), '');
});

test('history --unresolved keeps only open signed rows and combines filters', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  appendRow(home, signedFor({ id: ID_B, hash: 'sig-b' }));
  appendRow(home, settledRow({ id: ID_C, ts: `${DAY}T08:00:04.000Z`, ref: ID_B, hash: 'sig-b' }));
  appendRow(home, signedFor({
    id: ID_D, network: 'base', asset: 'ETH', amount: '0.001', to: BASE_TO,
    fee: '0.0001', feeAsset: 'ETH', hash: 'sig-d',
  }));

  const all = listHistory({ home, cluster: 'testnet', now: NOW, unresolved: true });
  assert.deepEqual(all.rows.map((row) => row.id), [ID_A, ID_D]);

  const solana = listHistory({ home, cluster: 'testnet', now: NOW, unresolved: true, network: 'solana' });
  assert.deepEqual(solana.rows.map((row) => row.id), [ID_A]);

  const usdc = listHistory({ home, cluster: 'testnet', now: NOW, unresolved: true, asset: 'USDC' });
  assert.deepEqual(usdc.rows.map((row) => row.id), [ID_A]);
});

test('history network and asset filters follow a resolution row to its ref', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  appendRow(home, settledRow({ id: ID_B, ts: `${DAY}T08:00:04.000Z`, ref: ID_A, hash: 'sig-a' }));
  appendRow(home, signedFor({
    id: ID_C, network: 'base', asset: 'ETH', amount: '0.001', to: BASE_TO,
    fee: '0.0001', feeAsset: 'ETH', hash: 'sig-c',
  }));
  appendRow(home, failedRow({ id: ID_D, ts: `${DAY}T08:00:08.000Z`, ref: MISSING_ID, error: 'reverted' }));

  const solana = listHistory({ home, cluster: 'testnet', now: NOW, network: 'solana' });
  assert.deepEqual(solana.rows.map((row) => row.id), [ID_A, ID_B]);

  const usdc = listHistory({ home, cluster: 'testnet', now: NOW, asset: 'USDC' });
  assert.deepEqual(usdc.rows.map((row) => row.id), [ID_A, ID_B]);

  const both = listHistory({ home, cluster: 'testnet', now: NOW, network: 'solana', asset: 'USDC' });
  assert.deepEqual(both.rows.map((row) => row.id), [ID_A, ID_B]);

  const unfiltered = listHistory({ home, cluster: 'testnet', now: NOW });
  assert.deepEqual(unfiltered.rows.map((row) => row.id), [ID_A, ID_B, ID_C, ID_D]);

  const io = captureIo();
  const code = await dispatch(['history', '--network', 'solana', '--asset', 'USDC', '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(io.out()).rows.map((/** @type {Record<string, unknown>} */ row) => row.id),
    [ID_A, ID_B]);
});

test('history never resolves, never locks and calls no chain method', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  const adapters = fakeAdapters({ status: 'settled' });
  const before = readFileSync(ledgerPath(home));

  listHistory({ home, cluster: 'testnet', now: NOW });
  listHistory({ home, cluster: 'testnet', now: NOW, unresolved: true });
  const io = captureIo();
  const code = await dispatch(['history', '--json'], {
    home, adapters, now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
  assert.equal(readRows(home).length, 1);
  assert.equal(fold(readRows(home), NOW, 'testnet').openRows.length, 1);
  assert.equal(existsSync(lockPath(home)), false);
  for (const adapter of [adapters.solana, adapters.base]) {
    assert.equal(adapter.calls.statusOf, 0);
    assert.equal(adapter.calls.buildAndSign, 0);
    assert.equal(adapter.calls.broadcast, 0);
    assert.equal(adapter.calls.estimateFee, 0);
    assert.equal(adapter.calls.preflight, 0);
    assert.equal(adapter.calls.balanceOf, 0);
  }
});

test('resolve appends one settled row and one failed row with error reverted', async () => {
  const settledHome = tempHome();
  appendRow(settledHome, signedFor());
  const settledAdapters = fakeAdapters({ status: 'settled' });
  await resolve(settledHome, settledAdapters, NOW, 'testnet');

  const settledRows = readRows(settledHome);
  assert.equal(settledRows.length, 2);
  const settled = settledRows[1];
  assert.ok(settled);
  assert.equal(settled.type, 'settled');
  assert.equal(settled.ref, ID_A);
  assert.equal(settled.hash, 'sig-a');
  assert.equal(settled.ts, NOW.toISOString());
  assert.equal(existsSync(lockPath(settledHome)), false);

  const failedHome = tempHome();
  appendRow(failedHome, signedFor());
  await resolve(failedHome, fakeAdapters({ status: 'failed' }), NOW, 'testnet');

  const failedRows = readRows(failedHome);
  assert.equal(failedRows.length, 2);
  const failed = failedRows[1];
  assert.ok(failed);
  assert.equal(failed.type, 'failed');
  assert.equal(failed.ref, ID_A);
  assert.equal(failed.error, 'reverted');
  assert.equal(existsSync(lockPath(failedHome)), false);
});

test('resolve expires Solana only after 90s and leaves Base open on unknown', async () => {
  const solanaHome = tempHome();
  appendRow(solanaHome, signedFor({ ts: NOW.toISOString() }));
  const solanaAdapters = fakeAdapters({ status: 'unknown' });

  await resolve(solanaHome, solanaAdapters, new Date(NOW.getTime() + 89_000), 'testnet');
  assert.equal(readRows(solanaHome).length, 1);
  assert.equal(fold(readRows(solanaHome), NOW, 'testnet').openRows.length, 1);

  await resolve(solanaHome, solanaAdapters, new Date(NOW.getTime() + 90_000), 'testnet');
  const rows = readRows(solanaHome);
  assert.equal(rows.length, 2);
  const expired = rows[1];
  assert.ok(expired);
  assert.equal(expired.type, 'expired');
  assert.equal(expired.ref, ID_A);
  assert.equal(expired.reason, 'blockhash-expired');
  assert.equal(fold(rows, new Date(NOW.getTime() + 90_000), 'testnet').openRows.length, 0);

  const baseHome = tempHome();
  appendRow(baseHome, signedFor({
    network: 'base', asset: 'ETH', amount: '0.001', to: BASE_TO,
    fee: '0.0001', feeAsset: 'ETH', hash: 'sig-base',
  }));
  await resolve(baseHome, fakeAdapters({ status: 'unknown' }), new Date(NOW.getTime() + 900_000), 'testnet');
  assert.equal(readRows(baseHome).length, 1);
  assert.equal(fold(readRows(baseHome), NOW, 'testnet').openRows.length, 1);
});

test('a row signed at 23:59 still counts on its signed day after a next-day resolve', async () => {
  const home = tempHome();
  const signedAt = new Date('2026-12-11T23:59:00.000Z');
  const nextDay = new Date('2026-12-12T00:00:10.000Z');
  appendRow(home, signedFor({ ts: signedAt.toISOString(), day: '2026-12-11' }));

  await resolve(home, fakeAdapters({ status: 'settled' }), nextDay, 'testnet');

  const rows = readRows(home);
  assert.equal(rows.length, 2);
  assert.equal(rows[1]?.type, 'settled');
  const signedDay = fold(rows, new Date('2026-12-11T23:59:30.000Z'), 'testnet');
  assert.equal(spentToday(signedDay.byAsset, 'solana', 'USDC'), parseAmount('1.25', 6));
  const followingDay = fold(rows, new Date('2026-12-12T00:00:30.000Z'), 'testnet');
  assert.equal(spentToday(followingDay.byAsset, 'solana', 'USDC'), 0n);
});

test('history defaults to the active cluster and allClusters keeps each row cluster', () => {
  const home = tempHome();
  appendRow(home, signedFor());
  appendRow(home, signedFor({
    id: ID_B, cluster: 'mainnet', ts: `${DAY}T09:00:00.000Z`, hash: 'mainnet-hash',
  }));

  const active = listHistory({ home, cluster: 'testnet' });
  assert.deepEqual(clustersOf(active.rows), ['testnet']);
  const both = listHistory({ home, cluster: 'testnet', allClusters: true });
  assert.equal(both.allClusters, true);
  assert.deepEqual(clustersOf(both.rows), ['testnet', 'mainnet']);
  const text = renderHistoryHuman(both);
  assert.match(text, / testnet /);
  assert.match(text, / mainnet /);
});

test('history resolution rows inherit the cluster of the signed row they reference', () => {
  const home = tempHome();
  appendRow(home, signedFor());
  appendRow(home, settledRow({ id: ID_B, ts: `${DAY}T08:00:04.000Z`, ref: ID_A, hash: 'sig-a' }));
  appendRow(home, signedFor({
    id: ID_C, cluster: 'mainnet', ts: `${DAY}T09:00:00.000Z`, hash: 'mainnet-hash',
  }));
  appendRow(home, settledRow({
    id: ID_D, ts: `${DAY}T09:00:04.000Z`, ref: ID_C, hash: 'mainnet-hash',
  }));

  const testnet = listHistory({ home, cluster: 'testnet' });
  assert.deepEqual(testnet.rows.map((row) => row.id), [ID_A, ID_B]);
  const mainnet = listHistory({ home, cluster: 'mainnet' });
  assert.deepEqual(mainnet.rows.map((row) => row.id), [ID_C, ID_D]);
  assert.deepEqual(clustersOf(mainnet.rows), ['mainnet', 'mainnet']);
});

/** @param {import('../../src/ledger/schema.mjs').Row[]} rows */
function clustersOf(rows) {
  return rows.map((row) => /** @type {{ cluster?: string }} */ (/** @type {unknown} */ (row)).cluster);
}

test('status finds a recorded hash across clusters and names its cluster', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  appendRow(home, signedFor({
    id: ID_B, cluster: 'mainnet', ts: `${DAY}T09:00:00.000Z`, hash: 'mainnet-hash',
  }));
  const io = captureIo();

  const code = await dispatch(['status', 'mainnet-hash', '--json'], {
    home, adapters: fakeAdapters({ status: 'settled' }), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  const result = JSON.parse(io.out());
  assert.equal(result.cluster, 'mainnet');
  assert.equal(result.network, 'solana');
  assert.deepEqual(recordedCluster(home, 'mainnet-hash'), { network: 'solana', cluster: 'mainnet' });
});

test('history --all-clusters via dispatch shows rows from both clusters', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  appendRow(home, signedFor({
    id: ID_B, cluster: 'mainnet', ts: `${DAY}T09:00:00.000Z`, hash: 'mainnet-hash',
  }));
  const io = captureIo();

  const code = await dispatch(['history', '--all-clusters'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  assert.match(io.out(), / testnet /);
  assert.match(io.out(), / mainnet /);
  assert.equal(io.out().trimEnd().split('\n').length, 2);
});

test('status refuses a --cluster contradicting the recorded cluster and names both', async () => {
  const home = tempHome();
  appendRow(home, signedFor());
  const io = captureIo();

  const code = await dispatch(['status', 'sig-a', '--cluster', 'mainnet'], {
    home, adapters: fakeAdapters({ status: 'settled' }), now: NOW, ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /testnet/);
  assert.match(io.err(), /mainnet/);
});

test('status refuses a --cluster downgrade contradicting a recorded mainnet cluster', async () => {
  const home = tempHome();
  appendRow(home, signedFor({
    id: ID_B, cluster: 'mainnet', ts: `${DAY}T09:00:00.000Z`, hash: 'mainnet-hash',
  }));
  const io = captureIo();

  const code = await dispatch(['status', 'mainnet-hash', '--cluster', 'testnet'], {
    home, adapters: fakeAdapters({ status: 'settled' }), now: NOW, ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /testnet/);
  assert.match(io.err(), /mainnet/);
});
