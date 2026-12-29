import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { readRows } from '../../src/ledger/append.mjs';
import { pendingPath } from '../../src/shared/paths.mjs';
import {
  BASE_TO,
  NOW,
  OPEN_POLICY,
  REQUEST_ID,
  SECOND_REQUEST_ID,
  captureIo,
  createBasePending,
  fakeAdapters,
  seedKeys,
  ttyStdin,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

/**
 * @param {string} home
 * @param {string} id
 * @returns {void}
 */
function corruptPending(home, id) {
  const path = pendingPath(home, id);
  if (existsSync(path)) chmodSync(path, 0o644);
  writeFileSync(path, '{"v":1,"id":');
}

/** @param {string} text @returns {void} */
function assertNoStack(text) {
  assert.equal(text.includes('\n    at '), false);
  assert.equal(text.includes('node:internal'), false);
}

test('a corrupt pending request is inert and exit 12 to send --request and approve', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const valid = createBasePending(home, { id: SECOND_REQUEST_ID });
  assert.equal(valid.id, SECOND_REQUEST_ID);
  createBasePending(home, { id: REQUEST_ID, amount: '2' });
  corruptPending(home, REQUEST_ID);
  const corruptBytes = readFileSync(pendingPath(home, REQUEST_ID));

  const list = captureIo();
  assert.equal(await dispatch(['pending', '--json'], { home, now: NOW, ...list.sinks }), 0);
  const listed = /** @type {{ requests: Array<{ id: string }> }} */ (JSON.parse(list.out()));
  assert.deepEqual(listed.requests.map((row) => row.id), [SECOND_REQUEST_ID]);
  assert.equal(list.err(), '');

  const send = captureIo();
  assert.equal(await dispatch(['send', '--request', REQUEST_ID, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...send.sinks,
  }), 12);
  assert.equal(JSON.parse(send.out()).error.code, 12);
  assert.match(send.err(), new RegExp(REQUEST_ID));

  const approveIo = captureIo();
  assert.equal(await dispatch(['approve', REQUEST_ID], {
    home, adapters: fakeAdapters(), now: NOW, stdin: ttyStdin('2\n'), ...approveIo.sinks,
  }), 12);
  assert.equal(approveIo.out(), '');
  assert.match(approveIo.err(), new RegExp(REQUEST_ID));

  assert.deepEqual(readFileSync(pendingPath(home, REQUEST_ID)), corruptBytes);
  assert.equal(existsSync(pendingPath(home, SECOND_REQUEST_ID)), true);
  assert.equal(readRows(home).length, 0);
  assertNoStack(list.out() + list.err() + send.out() + send.err()
    + approveIo.out() + approveIo.err());
});
