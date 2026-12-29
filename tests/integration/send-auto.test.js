import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, spentToday } from '../../src/ledger/fold.mjs';
import { approvePending, createPending, listPending } from '../../src/ledger/pending.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { autoSend } from '../../src/ops/send-auto.mjs';
import {
  ChainError,
  OpenRows,
  PolicyDenied,
  Reverted,
  UnknownOutcome,
  UsageError,
} from '../../src/shared/errors.mjs';
import { newUlid } from '../../src/shared/id.mjs';
import { setSleep } from '../../src/shared/sleep.mjs';
import {
  clusterKeyPath,
  keyPath,
  lockPath,
  pendingDir,
  policyPath,
} from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

setSleep(async () => {});

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
const BASE_TO = '0xabcdef0123456789abcdef0123456789abcdef01';
const OTHER_BASE_TO = `0x${'22'.repeat(20)}`;
const ROW_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-auto-'));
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

const AUTO_POLICY = {
  cluster: 'testnet',
  mode: 'auto',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
  base: {
    ETH: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
};

const CONFIRM_POLICY = { ...AUTO_POLICY, mode: 'confirm' };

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

/** @param {string} home @returns {import('../../src/ledger/schema.mjs').SignedRow} */
function onlySigned(home) {
  const signed = readRows(home).filter((row) => row.type === 'signed');
  assert.equal(signed.length, 1);
  return /** @type {import('../../src/ledger/schema.mjs').SignedRow} */ (signed[0]);
}

test('auto send signs once, appends no approvalId and a settled row, and writes no pending file', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters({ solana: { status: 'settled' } });

  const result = await autoSend({
    cluster: 'testnet',
    home, network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1.25', adapters, now: NOW,
  });

  assert.equal(result.mode, 'auto');
  assert.equal(result.requestId, null);
  assert.equal(result.outcome, 'settled');
  assert.equal(result.network, 'solana');
  assert.equal(result.asset, 'USDC');
  assert.equal(result.amount, '1.25');
  assert.equal(result.fee, '0.000005');
  assert.equal(result.feeAsset, 'SOL');
  assert.equal(typeof result.hash, 'string');
  assert.equal(Object.hasOwn(result, 'raw'), false);

  const signed = onlySigned(home);
  assert.equal(Object.hasOwn(signed, 'approvalId'), false);
  assert.equal(signed.hash, result.hash);
  assert.equal(signed.cluster, 'testnet');
  assert.equal(result.cluster, 'testnet');
  const rows = readRows(home);
  assert.equal(rows.length, 2);
  assert.ok(rows.some((row) => row.type === 'settled' && row.ref === signed.id));
  assert.equal(adapters.solana.calls.buildAndSign, 1);
  assert.equal(adapters.solana.calls.broadcast, 1);
  assert.equal(adapters.solana.calls.preflight, 1);
  assert.equal(existsSync(pendingDir(home)), false);
  assert.equal(existsSync(lockPath(home)), false);
});

test('a transport broadcast failure is unknown 5 and leaves the signed row open', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters({
    solana: {
      broadcast: async () => {
        throw new Error('connection reset');
      },
    },
  });

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(error instanceof ChainError, false);
      assert.equal(exitCodeFor(error), 5);
      const result = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(result.mode, 'auto');
      assert.equal(result.requestId, null);
      assert.equal(result.outcome, 'unknown');
      assert.equal(Object.hasOwn(result, 'raw'), false);
      assert.equal(error.message.includes('connection reset'), false);
      return true;
    },
  );

  const rows = readRows(home);
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  assert.equal(rows.some((row) => row.type === 'settled' || row.type === 'failed'), false);
  assert.equal(fold(rows, NOW, 'testnet').openRows.length, 1);
  assert.equal(existsSync(pendingDir(home)), false);
});

test('a definitive broadcast rejection appends one failed row and exits 8 with the result object', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters({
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

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ChainError);
      assert.equal(exitCodeFor(error), 8);
      assert.equal(error.detail.definitive, true);
      assert.equal(typeof error.detail.hash, 'string');
      const result = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(result.mode, 'auto');
      assert.equal(result.requestId, null);
      assert.equal(result.outcome, 'failed');
      assert.equal(result.hash, error.detail.hash);
      assert.equal(Object.hasOwn(result, 'raw'), false);
      assert.equal(JSON.stringify(error.detail).includes('row-raw'), false);
      return true;
    },
  );

  const rows = readRows(home);
  const signed = rows.find((row) => row.type === 'signed');
  assert.ok(signed);
  const failed = rows.filter((row) => row.type === 'failed');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].ref, signed.id);
  assert.equal(failed[0].error, 'node rejected');
  assert.equal(rows.some((row) => row.type === 'settled'), false);
  assert.equal(existsSync(pendingDir(home)), false);
});

test('a chain-reverted send appends a reverted failed row and maps outcome failed, never reverted', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters({ base: { status: 'failed' } });

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof Reverted);
      assert.equal(error.reason, 'reverted');
      assert.equal(exitCodeFor(error), 9);
      const result = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(result.mode, 'auto');
      assert.equal(result.outcome, 'failed');
      assert.notEqual(result.outcome, 'reverted');
      assert.equal(Object.hasOwn(result, 'raw'), false);
      return true;
    },
  );

  const rows = readRows(home);
  const failed = rows.filter((row) => row.type === 'failed');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].error, 'reverted');
  assert.equal(existsSync(pendingDir(home)), false);
});

test('an identical open send re-broadcasts the exact raw bytes without signing a second row', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  seedSigned(home, {
    id: ROW_ID, amount: '1.25', to: BASE_TO, hash: '0xexisting', raw: 'existing-raw',
  });
  /** @type {unknown} */ let broadcastRaw = null;
  const adapters = fakeAdapters({
    base: {
      statuses: ['unknown', 'settled'],
      broadcast: async (raw) => { broadcastRaw = raw; },
    },
  });

  const result = await autoSend({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.2500', adapters, now: NOW,
  });

  assert.equal(broadcastRaw, 'existing-raw');
  assert.equal(result.mode, 'auto');
  assert.equal(result.requestId, null);
  assert.equal(result.outcome, 'settled');
  assert.equal(result.hash, '0xexisting');
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.estimateFee, 0);
  assert.equal(adapters.base.calls.preflight, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
  const rows = readRows(home);
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  assert.ok(rows.some((row) => row.type === 'settled' && row.ref === ROW_ID));
  assert.equal(existsSync(pendingDir(home)), false);
});

test('an identical open send whose status stays unknown exits 5 without a second row', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  seedSigned(home, { id: ROW_ID, amount: '1.25', to: BASE_TO, hash: '0xexisting', raw: 'existing-raw' });
  const adapters = fakeAdapters({ base: { status: 'unknown' } });

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(exitCodeFor(error), 5);
      const result = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(result.mode, 'auto');
      assert.equal(result.outcome, 'unknown');
      return true;
    },
  );

  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 1);
  assert.equal(adapters.base.calls.statusOf, 4);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
});

test('an identical open send whose definitive broadcast error stays unknown 5 (R37)', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  seedSigned(home, { id: ROW_ID, amount: '1.25', to: BASE_TO, hash: '0xexisting', raw: 'existing-raw' });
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
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(exitCodeFor(error), 5);
      const result = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(result.mode, 'auto');
      assert.equal(result.outcome, 'unknown');
      assert.equal(result.hash, '0xexisting');
      return true;
    },
  );

  const rows = readRows(home);
  assert.equal(rows.some((row) => row.type === 'failed'), false);
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  const folded = fold(rows, NOW, 'testnet');
  assert.equal(folded.stateOf.get(ROW_ID), 'open');
  assert.equal(spentToday(folded.byAsset, 'base', 'USDC'), 1_250_000n);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
});

test('different amount, asset or recipient signs a fresh row instead of re-broadcasting', async () => {
  const cases = [
    { label: 'amount', network: 'base', asset: 'USDC', to: BASE_TO, amount: '2.5' },
    { label: 'recipient', network: 'base', asset: 'USDC', to: OTHER_BASE_TO, amount: '1.25' },
    { label: 'asset', network: 'base', asset: 'ETH', to: BASE_TO, amount: '0.1' },
  ];
  for (const item of cases) {
    const home = tempHome();
    seedKeys(home);
    writePolicy(home, AUTO_POLICY);
    seedSigned(home, { id: ROW_ID, amount: '1.25', to: BASE_TO, hash: '0xexisting', raw: 'existing-raw' });
    /** @type {unknown[]} */ const broadcastRaw = [];
    const adapters = fakeAdapters({
      base: {
        statuses: ['unknown', 'settled'],
        broadcast: async (raw) => { broadcastRaw.push(raw); },
      },
    });

    await autoSend({
      cluster: 'testnet',
      home, network: /** @type {'base'} */ (item.network),
      asset: item.asset, to: item.to, amount: item.amount, adapters, now: NOW,
    });

    assert.deepEqual(broadcastRaw.length, 1, item.label);
    assert.notEqual(broadcastRaw[0], 'existing-raw', item.label);
    assert.equal(adapters.base.calls.buildAndSign, 1, item.label);
    assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 2, item.label);
  }
});

test('an identical open reservation is re-broadcast before the daily guard; a different send is denied 4', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, {
    ...AUTO_POLICY,
    base: { ...AUTO_POLICY.base, USDC: { maxPerSend: '10', maxPerDay: '1' } },
  });
  seedSigned(home, { id: ROW_ID, amount: '5', to: BASE_TO, hash: '0xexisting', raw: 'existing-raw' });
  const adapters = fakeAdapters({ base: { status: 'unknown' } });

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '5', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      assert.equal(exitCodeFor(error), 5);
      return true;
    },
  );
  assert.equal(adapters.base.calls.estimateFee, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);

  await assert.rejects(
    autoSend({
      cluster: 'testnet',
      home, network: 'base', asset: 'USDC', to: OTHER_BASE_TO, amount: '1', adapters, now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof PolicyDenied);
      assert.equal(error.reason, 'daily-limit');
      assert.equal(exitCodeFor(error), 4);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
});

test('three open rows on the network exit 7 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  seedSigned(home, { id: ROW_ID, amount: '0.1', to: OTHER_BASE_TO, hash: '0xone', raw: 'one' });
  seedSigned(home, { id: '01ARZ3NDEKTSV4RRFFQ69G5FAX', amount: '0.2', to: BASE_TO, hash: '0xtwo', raw: 'two' });
  seedSigned(home, { id: '01ARZ3NDEKTSV4RRFFQ69G5FAY', amount: '0.3', to: OTHER_BASE_TO, hash: '0xthree', raw: 'three' });
  const adapters = fakeAdapters({ base: { status: 'unknown' } });

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof OpenRows);
      assert.equal(exitCodeFor(error), 7);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.preflight, 0);
  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 3);
});

test('a preflight failure is a generic ChainError 8 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters({
    base: {
      preflight: async () => {
        throw new Error('rpc down');
      },
    },
  });

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof ChainError);
      assert.equal(exitCodeFor(error), 8);
      assert.equal(Object.hasOwn(error.detail, 'result'), false);
      assert.equal(JSON.stringify(error.detail).includes('rpc down'), false);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(readRows(home).length, 0);
});

test('a missing key is UsageError 2 naming the network and path', async () => {
  const home = tempHome();
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters();

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(exitCodeFor(error), 2);
      assert.match(error.message, /base/);
      assert.ok(error.message.includes(keyPath(home, 'testnet', 'base')));
      assert.equal(error.message.includes(BASE_KEY), false);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
});

test('an invalid policy mode is UsageError 2 and nothing is signed', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, { ...AUTO_POLICY, mode: 'bogus' });
  const adapters = fakeAdapters();

  await assert.rejects(
    autoSend({ cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(exitCodeFor(error), 2);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0);
});

const BASE_ARGS = ['send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1.25'];

test('dispatch auto success prints exactly the sent block and nothing on stderr', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const io = captureIo();

  const code = await dispatch(BASE_ARGS, {
    home, adapters: fakeAdapters({ base: { status: 'settled' } }), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  const signed = onlySigned(home);
  assert.equal(io.out(), [
    'sent',
    'cluster: testnet',
    `hash:    ${signed.hash}`,
    'network: base (sepolia)',
    'asset:   USDC',
    'amount:  1.25',
    'fee:     0.0001 ETH',
    'outcome: settled',
    '',
  ].join('\n'));
  assert.equal(existsSync(pendingDir(home)), false);
});

test('dispatch auto 5 and 9 print the sent block with the outcome and the sentence on stderr', async () => {
  const unknownHome = tempHome();
  seedKeys(unknownHome);
  writePolicy(unknownHome, AUTO_POLICY);
  const unknownIo = captureIo();
  const unknownCode = await dispatch(BASE_ARGS, {
    home: unknownHome,
    adapters: fakeAdapters({ base: { status: 'unknown' } }),
    now: NOW,
    ...unknownIo.sinks,
  });
  assert.equal(unknownCode, 5);
  assert.match(unknownIo.out(), /^sent\n/);
  assert.ok(unknownIo.out().includes('outcome: unknown'));
  assert.match(unknownIo.err(), /^unknown: /);

  const failedHome = tempHome();
  seedKeys(failedHome);
  writePolicy(failedHome, AUTO_POLICY);
  const failedIo = captureIo();
  const failedCode = await dispatch(BASE_ARGS, {
    home: failedHome,
    adapters: fakeAdapters({ base: { status: 'failed' } }),
    now: NOW,
    ...failedIo.sinks,
  });
  assert.equal(failedCode, 9);
  assert.match(failedIo.out(), /^sent\n/);
  assert.ok(failedIo.out().includes('outcome: failed'));
  assert.match(failedIo.err(), /^reverted: /);
});

test('dispatch auto definitive rejection prints the failed result block and the sentence on stderr', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const io = captureIo();
  const code = await dispatch(BASE_ARGS, {
    home,
    adapters: fakeAdapters({
      base: {
        broadcast: async () => {
          throw new ChainError(
            'chain-error',
            'chain-error: the base node rejected the transaction',
            { network: 'base', method: 'broadcast', definitive: true },
          );
        },
      },
    }),
    now: NOW,
    ...io.sinks,
  });

  assert.equal(code, 8);
  assert.match(io.out(), /^sent\n/);
  assert.ok(io.out().includes('outcome: failed'));
  assert.match(io.err(), /^chain-error: the base node rejected the transaction\n$/);
  assert.equal(io.out().includes('raw'), false);
});

test('dispatch pre-signature 8 prints nothing on stdout and the sentence on stderr', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const io = captureIo();
  const code = await dispatch(BASE_ARGS, {
    home,
    adapters: fakeAdapters({
      base: {
        preflight: async () => {
          throw new Error('rpc down');
        },
      },
    }),
    now: NOW,
    ...io.sinks,
  });

  assert.equal(code, 8);
  assert.equal(io.out(), '');
  assert.match(io.err(), /^chain-error: preflight for /);
  assert.equal(io.err().includes('rpc down'), false);
});

test('dispatch auto --json shapes results and attaches error only at 8 and 9', async () => {
  const okHome = tempHome();
  seedKeys(okHome);
  writePolicy(okHome, AUTO_POLICY);
  const okIo = captureIo();
  const okCode = await dispatch([...BASE_ARGS, '--json'], {
    home: okHome, adapters: fakeAdapters(), now: NOW, ...okIo.sinks,
  });
  assert.equal(okCode, 0);
  assert.equal(okIo.err(), '');
  const ok = JSON.parse(okIo.out());
  assert.equal(ok.mode, 'auto');
  assert.equal(ok.requestId, null);
  assert.equal(ok.outcome, 'settled');
  assert.equal('error' in ok, false);

  const unknownHome = tempHome();
  seedKeys(unknownHome);
  writePolicy(unknownHome, AUTO_POLICY);
  const unknownIo = captureIo();
  const unknownCode = await dispatch([...BASE_ARGS, '--json'], {
    home: unknownHome,
    adapters: fakeAdapters({ base: { status: 'unknown' } }),
    now: NOW,
    ...unknownIo.sinks,
  });
  assert.equal(unknownCode, 5);
  const unknown = JSON.parse(unknownIo.out());
  assert.equal(unknown.mode, 'auto');
  assert.equal(unknown.outcome, 'unknown');
  assert.equal('error' in unknown, false);
  assert.match(unknownIo.err(), /^unknown: /);

  const failedHome = tempHome();
  seedKeys(failedHome);
  writePolicy(failedHome, AUTO_POLICY);
  const failedIo = captureIo();
  const failedCode = await dispatch([...BASE_ARGS, '--json'], {
    home: failedHome,
    adapters: fakeAdapters({ base: { status: 'failed' } }),
    now: NOW,
    ...failedIo.sinks,
  });
  assert.equal(failedCode, 9);
  const failed = JSON.parse(failedIo.out());
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.error.code, 9);
  assert.equal(failed.error.reason, 'reverted');
  assert.equal(JSON.stringify(failed).includes('raw'), false);
  assert.match(failedIo.err(), /^reverted: /);

  const rejectionHome = tempHome();
  seedKeys(rejectionHome);
  writePolicy(rejectionHome, AUTO_POLICY);
  const rejectionIo = captureIo();
  const rejectionCode = await dispatch([...BASE_ARGS, '--json'], {
    home: rejectionHome,
    adapters: fakeAdapters({
      base: {
        broadcast: async () => {
          throw new ChainError(
            'chain-error',
            'chain-error: the base node rejected the transaction',
            { network: 'base', method: 'broadcast', definitive: true },
          );
        },
      },
    }),
    now: NOW,
    ...rejectionIo.sinks,
  });
  assert.equal(rejectionCode, 8);
  const rejection = JSON.parse(rejectionIo.out());
  assert.equal(rejection.outcome, 'failed');
  assert.equal(typeof rejection.hash, 'string');
  assert.equal(rejection.error.code, 8);
  assert.equal(rejection.error.reason, 'chain-error');
  assert.equal(JSON.stringify(rejection).includes('raw'), false);
  assert.match(rejectionIo.err(), /^chain-error: the base node rejected the transaction/);

  const preflightHome = tempHome();
  seedKeys(preflightHome);
  writePolicy(preflightHome, AUTO_POLICY);
  const preflightIo = captureIo();
  const preflightCode = await dispatch([...BASE_ARGS, '--json'], {
    home: preflightHome,
    adapters: fakeAdapters({
      base: {
        preflight: async () => {
          throw new Error('rpc down');
        },
      },
    }),
    now: NOW,
    ...preflightIo.sinks,
  });
  assert.equal(preflightCode, 8);
  const envelope = JSON.parse(preflightIo.out());
  assert.equal(envelope.error.code, 8);
  assert.equal(envelope.error.reason, 'chain-error');
  assert.equal('mode' in envelope, false);
  assert.equal('hash' in envelope, false);
  assert.match(preflightIo.err(), /^chain-error: preflight for /);
});

test('confirm mode still returns the approval path and --request stays confirm-shaped', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, CONFIRM_POLICY);
  const plainIo = captureIo();

  const plainCode = await dispatch(BASE_ARGS, {
    home, adapters: fakeAdapters(), now: NOW, ...plainIo.sinks,
  });
  assert.equal(plainCode, 11);
  assert.match(plainIo.out(), /^approval required\n/);
  assert.equal(plainIo.err(), '');
  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 0);
  assert.equal(listPending(home).length, 1);
});

test('send --request executes a pending file on an auto policy and reports auto mode', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const pending = createPending(home, {
    id: newUlid(NOW),
    now: NOW,
    intent: { cluster: 'testnet', network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25' },
    feeEstimate: '0.0001',
    feeAsset: 'ETH',
    policyMode: 'auto',
  });
  approvePending(home, pending.id, NOW);
  const io = captureIo();

  const code = await dispatch(['send', '--request', pending.id, '--network', 'base', '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });
  assert.equal(code, 0);
  assert.equal(io.err(), '');
  const result = JSON.parse(io.out());
  assert.equal(result.mode, 'auto', 'the result names the policy, not the route');
  assert.equal(result.requestId, pending.id);
  assert.equal(result.outcome, 'settled');
  const signed = onlySigned(home);
  assert.equal(signed.approvalId, pending.id);
});

test('send --request with a mode-mismatched pending file exits 12', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const pending = createPending(home, {
    id: newUlid(NOW),
    now: NOW,
    intent: { cluster: 'testnet', network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25' },
    feeEstimate: '0.0001',
    feeAsset: 'ETH',
    policyMode: 'confirm',
  });
  approvePending(home, pending.id, NOW);
  const io = captureIo();

  const code = await dispatch(['send', '--request', pending.id], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });
  assert.equal(code, 12);
  assert.equal(io.out(), '');
  assert.ok(io.err().length > 0);
  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 0);
});
