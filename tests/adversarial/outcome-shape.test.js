import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { readRows } from '../../src/ledger/append.mjs';
import { ChainError } from '../../src/shared/errors.mjs';
import { setSleep } from '../../src/shared/sleep.mjs';
import {
  AUTO_POLICY,
  BASE_TO,
  NOW,
  captureIo,
  fakeAdapters,
  seedKeys,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

setSleep(async () => {});

const RAW = 'cmV2ZXJ0ZWQtcmF3LWJ5dGVz';
const SEND = [
  'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1', '--json',
];

/**
 * One auto send on a fresh home: the shortest path that reaches the broadcast
 * outcome without a pending request.
 *
 * @param {import('node:test').TestContext} t
 * @param {ReturnType<typeof fakeAdapters>} adapters
 * @returns {Promise<{ home: string, code: number, out: string, err: string }>}
 */
async function autoSend(t, adapters) {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const io = captureIo();
  const code = await dispatch(SEND, { home, adapters, now: NOW, ...io.sinks });
  return { home, code, out: io.out(), err: io.err() };
}

/** @param {string} text @returns {void} */
function assertNoRaw(text) {
  assert.equal(text.includes(RAW), false);
}

test('8, 9 and 5 are distinguished by error and outcome structure, never message text', async (t) => {
  const eight = await autoSend(t, fakeAdapters({
    base: {
      buildAndSign: async () => ({ hash: '0xdefinitive', raw: RAW }),
      broadcast: async () => {
        throw new ChainError('chain-error', 'chain-error: node rejected the bytes', {
          definitive: true,
        });
      },
    },
  }));
  assert.equal(eight.code, 8);
  const rejected = JSON.parse(eight.out);
  assert.equal(rejected.hash, '0xdefinitive');
  assert.equal(rejected.outcome, 'failed');
  assert.equal(Object.hasOwn(rejected, 'error'), true);
  assert.equal(rejected.error.code, 8);
  assert.equal(rejected.error.reason, 'chain-error');
  assert.equal(Object.hasOwn(rejected, 'raw'), false);
  assertNoRaw(eight.out);
  assertNoRaw(eight.err);
  assert.equal(readRows(eight.home).find((row) => row.type === 'signed')?.raw, RAW);

  const nine = await autoSend(t, fakeAdapters({
    base: {
      status: 'failed',
      buildAndSign: async () => ({ hash: '0xreverted', raw: RAW }),
    },
  }));
  assert.equal(nine.code, 9);
  const reverted = JSON.parse(nine.out);
  assert.equal(reverted.hash, '0xreverted');
  assert.equal(reverted.outcome, 'failed');
  assert.equal(Object.hasOwn(reverted, 'error'), true);
  assert.equal(reverted.error.code, 9);
  assert.equal(reverted.error.reason, 'reverted');
  assert.equal(Object.hasOwn(reverted, 'raw'), false);
  assertNoRaw(nine.out);
  assertNoRaw(nine.err);
  assert.equal(readRows(nine.home).find((row) => row.type === 'signed')?.raw, RAW);

  const five = await autoSend(t, fakeAdapters({
    base: {
      status: 'unknown',
      buildAndSign: async () => ({ hash: '0xunknown', raw: RAW }),
    },
  }));
  assert.equal(five.code, 5);
  const unknown = JSON.parse(five.out);
  assert.equal(unknown.hash, '0xunknown');
  assert.equal(unknown.outcome, 'unknown');
  assert.equal(Object.hasOwn(unknown, 'error'), false);
  assert.equal(Object.hasOwn(unknown, 'raw'), false);
  assertNoRaw(five.out);
  assertNoRaw(five.err);

  assert.notEqual(rejected.error.code, reverted.error.code);
  assert.notEqual(rejected.error.reason, reverted.error.reason);
  assert.equal(rejected.outcome, reverted.outcome);
  assert.equal(Object.hasOwn(rejected, 'error'), true);
  assert.equal(Object.hasOwn(reverted, 'error'), true);
  assert.equal(Object.hasOwn(unknown, 'error'), false);
});
