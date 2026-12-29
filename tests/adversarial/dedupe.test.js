import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { readRows } from '../../src/ledger/append.mjs';
import { readPending } from '../../src/ledger/pending.mjs';
import { intentHash } from '../../src/shared/json.mjs';
import {
  BASE_TO,
  NOW,
  OPEN_POLICY,
  captureIo,
  fakeAdapters,
  pendingFiles,
  seedKeys,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

/**
 * @param {string} amount
 * @returns {string[]}
 */
function sendArgs(amount) {
  return ['send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', amount];
}

test('1.25 and 1.2500 are one intent: one pending file, one intent hash, one id', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const first = captureIo();
  assert.equal(await dispatch(sendArgs('1.25'), {
    home, adapters, now: NOW, ...first.sinks,
  }), 11);
  const firstId = /^request: (\S+)$/m.exec(first.out())?.[1];
  assert.equal(typeof firstId, 'string');
  assert.equal(first.err(), '');

  const second = captureIo();
  assert.equal(await dispatch(sendArgs('1.2500'), {
    home, adapters, now: NOW, ...second.sinks,
  }), 11);
  const secondId = /^request: (\S+)$/m.exec(second.out())?.[1];
  assert.equal(secondId, firstId);
  assert.match(second.out(), /^existing request reused$/m);
  assert.equal(second.err(), '');

  const files = pendingFiles(home);
  assert.equal(files.length, 1);
  const id = /** @type {string} */ (firstId);
  const pending = readPending(home, id);
  assert.equal(pending.amount, '1.25');
  assert.equal(pending.to, BASE_TO);
  assert.deepEqual(
    new Set(files.map((name) => readPending(home, name.slice(0, -5)).intentHash)).size,
    1,
  );
  assert.equal(pending.intentHash, intentHash({
    network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25',
  }));
  assert.equal(readRows(home).length, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
});
