import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, spentToday } from '../../src/ledger/fold.mjs';
import { resolve } from '../../src/ledger/resolve.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { parseAmount } from '../../src/shared/amount.mjs';
import { SOL_TO, fakeAdapters } from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const SIGNED_AT = new Date('2026-12-11T23:59:00.000Z');
const NEXT_DAY = new Date('2026-12-12T00:00:10.000Z');

test('a 23:59 signed row still counts on its signed day after next-day settlement', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, signedRow({
    id: ID,
    ts: SIGNED_AT.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    to: SOL_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-midnight',
    raw: 'cmF3LW1pZG5pZ2h0',
  }));
  const adapters = fakeAdapters({ solana: { status: 'settled' } });

  await resolve(home, adapters, NEXT_DAY, 'testnet');

  const rows = readRows(home);
  assert.equal(rows.length, 2);
  const signed = rows[0];
  const settled = rows[1];
  assert.ok(signed && signed.type === 'signed');
  assert.ok(settled && settled.type === 'settled');
  assert.equal(signed.day, '2026-12-11');
  assert.equal(settled.ref, ID);
  assert.equal(settled.ts, NEXT_DAY.toISOString());

  const amount = parseAmount('1.25', 6);
  const signedDay = fold(rows, new Date('2026-12-11T23:59:30.000Z'), 'testnet');
  assert.equal(spentToday(signedDay.byAsset, 'solana', 'USDC'), amount);
  assert.deepEqual(signedDay.byAsset.solana.USDC, { settled: amount, open: 0n });
  assert.equal(signedDay.stateOf.get(ID), 'settled');
  assert.equal(signedDay.openRows.length, 0);

  const followingDay = fold(rows, new Date('2026-12-12T00:00:30.000Z'), 'testnet');
  assert.equal(spentToday(followingDay.byAsset, 'solana', 'USDC'), 0n);
  assert.deepEqual(followingDay.byAsset.solana.USDC, { settled: 0n, open: 0n });
  assert.equal(followingDay.stateOf.get(ID), 'settled');
});
