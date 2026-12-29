import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { settledRow, signedRow } from '../../src/ledger/schema.mjs';
import { ledgerPath } from '../../src/shared/paths.mjs';
import {
  AUTO_POLICY,
  BASE_KEY,
  BASE_TO,
  NOW,
  captureIo,
  fakeAdapters,
  pendingFiles,
  seedKeys,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';

/**
 * A settled ledger row with a large amount: if the implementation ever used
 * the ledger as a balance, the guard would see this number instead of the RPC
 * answer. The daily limit is high enough that the row never denies on its own.
 *
 * @param {string} home
 * @returns {void}
 */
function seedSpentRow(home) {
  appendRow(home, signedRow({
    id: ID_A,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '9',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xsettled-before',
    raw: '0xspentraw',
  }));
  appendRow(home, settledRow({
    id: ID_B, ts: NOW.toISOString(), ref: ID_A, hash: '0xsettled-before',
  }));
}

test('a lying low token balance flows into the guard unchanged and the ledger is never a balance', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  seedSpentRow(home);
  const before = readFileSync(ledgerPath(home));
  const adapters = fakeAdapters({
    base: { balances: { ETH: '2', USDC: '0.000123' } },
  });
  const address = adapters.base.addressOf(BASE_KEY);

  const io = captureIo();
  assert.equal(await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1.25', '--json',
  ], { home, adapters, now: NOW, ...io.sinks }), 6);

  assert.ok(io.err().includes(
    `insufficient: USDC balance does not cover amount; `
      + `shortfall 1249877 USDC base units; top up ${address}`,
  ));
  const envelope = JSON.parse(io.out());
  assert.equal(envelope.error.code, 6);
  assert.equal(envelope.error.reason, 'insufficient-funds');
  assert.deepEqual(envelope.error.detail, {
    asset: 'USDC',
    amount: '1250000',
    fee: '100000000000000',
    balance: '123',
    shortfall: '1249877',
    address,
  });
  const serialized = JSON.stringify(envelope);
  assert.equal(serialized.includes(BASE_KEY), false);
  assert.equal(serialized.includes('raw'), false);
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
  assert.equal(readRows(home).length, 2);
  assert.deepEqual(pendingFiles(home), []);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
});

test('a lying low native balance is consumed exactly for amount plus fee', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters({
    base: { balances: { ETH: '0.0001', USDC: '100' } },
  });
  const address = adapters.base.addressOf(BASE_KEY);

  const io = captureIo();
  assert.equal(await dispatch([
    'send', '--network', 'base', '--asset', 'ETH', '--to', BASE_TO, '--amount', '0.5', '--json',
  ], { home, adapters, now: NOW, ...io.sinks }), 6);

  assert.ok(io.err().includes(
    `insufficient: ETH balance does not cover amount plus fee; `
      + `shortfall 500000000000000000 ETH base units; top up ${address}`,
  ));
  const envelope = JSON.parse(io.out());
  assert.equal(envelope.error.code, 6);
  assert.deepEqual(envelope.error.detail, {
    asset: 'ETH',
    amount: '500000000000000000',
    fee: '100000000000000',
    balance: '100000000000000',
    shortfall: '500000000000000000',
    address,
  });
  assert.equal(readRows(home).length, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
});

test('a fee-only shortage still carries the token amount and the native fee shortfall', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters({
    base: { balances: { ETH: '0.00005', USDC: '100' } },
  });
  const address = adapters.base.addressOf(BASE_KEY);

  const io = captureIo();
  assert.equal(await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1.25', '--json',
  ], { home, adapters, now: NOW, ...io.sinks }), 6);

  assert.ok(io.err().includes(
    `insufficient: ETH balance does not cover fee; `
      + `shortfall 50000000000000 ETH base units; top up ${address}`,
  ));
  const envelope = JSON.parse(io.out());
  assert.equal(envelope.error.code, 6);
  assert.deepEqual(envelope.error.detail, {
    asset: 'ETH',
    amount: '1250000',
    fee: '100000000000000',
    balance: '50000000000000',
    shortfall: '50000000000000',
    address,
  });
  const serialized = JSON.stringify(envelope);
  assert.equal(serialized.includes(BASE_KEY), false);
  assert.equal(serialized.includes('raw'), false);
  assert.equal(readRows(home).length, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
});
