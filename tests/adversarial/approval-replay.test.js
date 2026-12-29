import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { setSleep } from '../../src/shared/sleep.mjs';
import {
  BASE_TO,
  NOW,
  OPEN_POLICY,
  REQUEST_ID,
  captureIo,
  createBasePending,
  fakeAdapters,
  pendingFiles,
  seedKeys,
  ttyStdin,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

setSleep(async () => {});

const ROW_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const RAW = 'cmVwbGF5LXJhdy1ieXRlcw==';

/**
 * @param {string} home
 * @param {{ approved?: boolean }} [options]
 * @returns {import('../../src/ledger/pending.mjs').PendingRequest}
 */
function pending(home, options = {}) {
  return createBasePending(home, { id: REQUEST_ID, approved: options.approved !== false });
}

test('an approval consumed by a settled send cannot be approved a second time', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  pending(home, { approved: false });

  const approve = captureIo();
  assert.equal(await dispatch(['approve', REQUEST_ID], {
    home, adapters: fakeAdapters(), now: NOW, stdin: ttyStdin('1.2500\n'), ...approve.sinks,
  }), 0);
  assert.equal(approve.err(), '');

  const adapters = fakeAdapters();
  const send = captureIo();
  assert.equal(await dispatch(['send', '--request', REQUEST_ID, '--json'], {
    home, adapters, now: NOW, ...send.sinks,
  }), 0);
  const result = JSON.parse(send.out());
  assert.equal(result.outcome, 'settled');
  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 1);
  assert.equal(adapters.base.calls.buildAndSign, 1);

  const second = captureIo();
  assert.equal(await dispatch(['approve', REQUEST_ID], {
    home, adapters, now: NOW, stdin: ttyStdin('1.25\n'), ...second.sinks,
  }), 12);
  assert.equal(second.out(), '');
  assert.match(second.err(), new RegExp(REQUEST_ID));

  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 1);
  assert.equal(readRows(home).filter((row) => row.type === 'settled').length, 1);
  assert.equal(adapters.base.calls.buildAndSign, 1);
  assert.equal(adapters.base.calls.broadcast, 1);
  assert.deepEqual(pendingFiles(home), []);
});

test('crash replay re-broadcasts the signed row raw, with no second signature or pending', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  pending(home);
  appendRow(home, signedRow({
    id: ROW_ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '1.25',
    to: BASE_TO,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: '0xalready-signed',
    raw: RAW,
    approvalId: REQUEST_ID,
  }));
  /** @type {string[]} */ const broadcast = [];
  const adapters = fakeAdapters({
    base: {
      statuses: ['unknown', 'settled'],
      broadcast: async (raw) => { broadcast.push(raw); },
    },
  });

  const io = captureIo();
  assert.equal(await dispatch(['send', '--request', REQUEST_ID, '--json'], {
    home, adapters, now: NOW, ...io.sinks,
  }), 0);

  assert.equal(io.err(), '');
  const result = JSON.parse(io.out());
  assert.equal(result.hash, '0xalready-signed');
  assert.equal(result.outcome, 'settled');
  assert.equal(result.requestId, REQUEST_ID);
  assert.deepEqual(broadcast, [RAW]);
  assert.equal(adapters.base.log.broadcast[0]?.[0], RAW);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 1);
  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 1);
  assert.equal(readRows(home).find((row) => row.type === 'signed')?.raw, RAW);
  assert.equal(readRows(home).filter((row) => row.type === 'settled').length, 1);
  assert.deepEqual(pendingFiles(home), []);
});
