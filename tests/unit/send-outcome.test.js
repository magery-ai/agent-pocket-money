import { test } from 'node:test';
import assert from 'node:assert/strict';
import { broadcastOutcome } from '../../src/ops/send-outcome.mjs';
import { readRows } from '../../src/ledger/append.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { Reverted, UnknownOutcome } from '../../src/shared/errors.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const NOW = new Date('2026-12-12T12:00:00.000Z');
const ROW_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const TO = `0x${'ab'.repeat(20)}`;

function row() {
  return signedRow({
    id: ROW_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '1',
    to: TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xhash',
    raw: 'raw',
  });
}

test('broadcastOutcome retries unknown twice with 1s waits and stops on settled', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  /** @type {number[]} */
  const waits = [];
  const adapter = makeFakeAdapter({
    network: 'base',
    statuses: ['unknown', 'unknown', 'settled'],
  });

  const result = await broadcastOutcome({
    home, row: row(), adapter, now: NOW, requestId: null, mode: 'auto',
    wait: async (ms) => { waits.push(ms); },
  });

  assert.equal(result.outcome, 'settled');
  assert.equal(adapter.calls.statusOf, 3);
  assert.deepEqual(waits, [1000, 1000]);
  assert.equal(readRows(home).filter((entry) => entry.type === 'settled').length, 1);
});

test('broadcastOutcome reports unknown only after three unknown attempts', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  /** @type {number[]} */
  const waits = [];
  const adapter = makeFakeAdapter({ network: 'base', status: 'unknown' });

  await assert.rejects(
    broadcastOutcome({
      home, row: row(), adapter, now: NOW, requestId: null, mode: 'auto',
      wait: async (ms) => { waits.push(ms); },
    }),
    (error) => {
      assert.ok(error instanceof UnknownOutcome);
      const result = /** @type {import('../../src/ops/send-sign.mjs').SendResult} */ (error.detail.result);
      assert.equal(result.outcome, 'unknown');
      return true;
    },
  );

  assert.equal(adapter.calls.statusOf, 3);
  assert.deepEqual(waits, [1000, 1000]);
  assert.equal(readRows(home).length, 0);
});

test('broadcastOutcome stops early on failed and waits only once', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  /** @type {number[]} */
  const waits = [];
  const adapter = makeFakeAdapter({
    network: 'base',
    statuses: ['unknown', 'failed'],
  });

  await assert.rejects(
    broadcastOutcome({
      home, row: row(), adapter, now: NOW, requestId: null, mode: 'auto',
      wait: async (ms) => { waits.push(ms); },
    }),
    (error) => {
      assert.ok(error instanceof Reverted);
      return true;
    },
  );

  assert.equal(adapter.calls.statusOf, 2);
  assert.deepEqual(waits, [1000]);
  assert.equal(readRows(home).filter((entry) => entry.type === 'failed').length, 1);
});

test('broadcastOutcome treats a statusOf throw as unknown and keeps retrying', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  let attempts = 0;
  const adapter = makeFakeAdapter({
    network: 'base',
    statusOf: async () => {
      attempts += 1;
      if (attempts < 2) throw new Error('rpc down');
      return 'settled';
    },
  });
  /** @type {number[]} */
  const waits = [];

  const result = await broadcastOutcome({
    home, row: row(), adapter, now: NOW, requestId: null, mode: 'auto',
    wait: async (ms) => { waits.push(ms); },
  });

  assert.equal(result.outcome, 'settled');
  assert.equal(adapter.calls.statusOf, 2);
  assert.deepEqual(waits, [1000]);
});
