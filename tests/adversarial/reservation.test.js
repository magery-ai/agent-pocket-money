import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, spentToday } from '../../src/ledger/fold.mjs';
import { resolve } from '../../src/ledger/resolve.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { parseAmount } from '../../src/shared/amount.mjs';
import { BASE_TO, NOW, SOL_TO, fakeAdapters } from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

test('Base "no record" keeps the row open and reserved at any age', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, signedRow({
    id: ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'ETH',
    amount: '0.5',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xstuck-nonce',
    raw: '0xrawstucknonce',
  }));
  const adapters = fakeAdapters({ base: { status: 'unknown' } });
  const muchLater = new Date(NOW.getTime() + 60 * 60 * 1000);

  await resolve(home, adapters, muchLater, 'testnet');

  assert.equal(adapters.base.calls.statusOf, 1);
  const rows = readRows(home);
  assert.equal(rows.length, 1);
  const state = fold(rows, muchLater, 'testnet');
  assert.equal(state.openRows.length, 1);
  assert.equal(state.stateOf.get(ID), 'open');
  assert.deepEqual(state.byAsset.base.ETH, {
    settled: 0n,
    open: parseAmount('0.5', 18),
  });
  assert.equal(spentToday(state.byAsset, 'base', 'ETH'), parseAmount('0.5', 18));
});

test('only Solana expiry releases the reservation, at exactly 90 seconds', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, signedRow({
    id: ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    to: SOL_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-expiring',
    raw: 'cmF3LWV4cGlyaW5n',
  }));
  const adapters = fakeAdapters({ solana: { status: 'unknown' } });
  const amount = parseAmount('1.25', 6);

  await resolve(home, adapters, new Date(NOW.getTime() + 89_000), 'testnet');

  assert.equal(readRows(home).length, 1);
  const at89 = fold(readRows(home), new Date(NOW.getTime() + 89_000), 'testnet');
  assert.equal(at89.openRows.length, 1);
  assert.equal(spentToday(at89.byAsset, 'solana', 'USDC'), amount);

  await resolve(home, adapters, new Date(NOW.getTime() + 90_000), 'testnet');

  const rows = readRows(home);
  assert.equal(rows.length, 2);
  const expired = rows[1];
  assert.ok(expired && expired.type === 'expired');
  assert.equal(expired.ref, ID);
  assert.equal(expired.reason, 'blockhash-expired');
  assert.equal(expired.ts, new Date(NOW.getTime() + 90_000).toISOString());
  const at90 = fold(rows, new Date(NOW.getTime() + 90_000), 'testnet');
  assert.equal(at90.openRows.length, 0);
  assert.equal(spentToday(at90.byAsset, 'solana', 'USDC'), 0n);
});
