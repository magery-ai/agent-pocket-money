import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { ledgerPath, policyPath } from '../../src/shared/paths.mjs';
import {
  BASE_TO,
  NOW,
  captureIo,
  fakeAdapters,
  pendingFiles,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const ID_C = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const SEND = [
  'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1', '--json',
];

/** @param {string} text @returns {void} */
function assertNoStack(text) {
  assert.equal(text.includes('\n    at '), false);
  assert.equal(text.includes('node:internal'), false);
}

test('a malformed policy is config error 2 for policy, send and balance, never a crash', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  writeFileSync(policyPath(home), '{not json\n');

  const broken = captureIo();
  assert.equal(await dispatch(['policy'], { home, now: NOW, ...broken.sinks }), 2);
  assert.equal(broken.out(), '');
  assert.match(broken.err(), /not valid JSON/);
  assert.ok(broken.err().includes(policyPath(home)));
  assertNoStack(broken.out() + broken.err());

  for (const argv of [['policy', '--json'], SEND, ['balance', '--json']]) {
    const io = captureIo();
    assert.equal(await dispatch(argv, {
      home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
    }), 2, argv.join(' '));
    const envelope = JSON.parse(io.out());
    assert.equal(envelope.error.code, 2);
    assert.match(envelope.error.message, /not valid JSON/);
    assertNoStack(io.out());
    assertNoStack(io.err());
  }
  assert.deepEqual(pendingFiles(home), []);

  writePolicy(home, {});
  const missingMode = captureIo();
  assert.equal(await dispatch(['policy'], { home, now: NOW, ...missingMode.sinks }), 2);
  assert.equal(missingMode.out(), '');
  assert.match(missingMode.err(), /field "mode"/);
  assert.ok(missingMode.err().includes(policyPath(home)));
  assertNoStack(missingMode.out() + missingMode.err());

  const missingModeBalance = captureIo();
  assert.equal(await dispatch(['balance', '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...missingModeBalance.sinks,
  }), 2);
  assert.equal(JSON.parse(missingModeBalance.out()).error.code, 2);
  assertNoStack(missingModeBalance.out());
});

test('malformed complete ledger lines are inert and the bytes are unchanged', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, signedRow({
    id: ID_A,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    to: BASE_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-a',
    raw: 'cmF3LWE=',
  }));
  appendFileSync(ledgerPath(home), 'not json at all\n');
  appendFileSync(ledgerPath(home), `{"v":1,"id":"${ID_C}"}\n`);
  appendRow(home, signedRow({
    id: ID_B,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '2.5',
    to: BASE_TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-b',
    raw: 'cmF3LWI=',
  }));
  const before = readFileSync(ledgerPath(home));

  assert.deepEqual(readRows(home).map((row) => row.id), [ID_A, ID_B]);
  const io = captureIo();
  assert.equal(await dispatch(['history', '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  }), 0);
  assert.equal(io.err(), '');
  const history = /** @type {{ rows: Array<{ id: string }> }} */ (JSON.parse(io.out()));
  assert.deepEqual(history.rows.map((row) => row.id), [ID_A, ID_B]);
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
});
