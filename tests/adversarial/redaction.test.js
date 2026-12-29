import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { readRows } from '../../src/ledger/append.mjs';
import { ledgerPath, pendingPath, clusterKeyPath } from '../../src/shared/paths.mjs';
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

const KEY_CANARY = 'c0dec0de'.repeat(8);
const RAW_CANARY = 'cmF3LWNhbmFyeS1ieXRlcw==';
const PENDING_CANARY = 'pending-intent-canary-7f3a';

/**
 * Add a field the pending validator ignores, standing in for any content the
 * file may hold that no command may print.
 *
 * @param {string} home
 * @param {string} id
 * @returns {void}
 */
function plantCanary(home, id) {
  const path = pendingPath(home, id);
  const body = JSON.parse(readFileSync(path, 'utf8'));
  body.canary = PENDING_CANARY;
  writeFileSync(path, `${JSON.stringify(body)}\n`);
}

test('no key hex, raw bytes or pending contents reach any command channel', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home, { solana: KEY_CANARY, base: KEY_CANARY });
  writePolicy(home, OPEN_POLICY);

  createBasePending(home, { id: REQUEST_ID, approved: true });
  plantCanary(home, REQUEST_ID);
  createBasePending(home, { id: SECOND_REQUEST_ID, amount: '2' });
  plantCanary(home, SECOND_REQUEST_ID);

  const adapters = fakeAdapters({
    base: {
      status: 'settled',
      buildAndSign: async () => ({ hash: '0xc0ffeehash', raw: RAW_CANARY }),
    },
  });
  /** @type {{ label: string, out: () => string, err: () => string }[]} */
  const channels = [];
  /** @param {string} label @param {ReturnType<typeof captureIo>} io @returns {ReturnType<typeof captureIo>} */
  const collect = (label, io) => {
    channels.push({ label, out: io.out, err: io.err });
    return io;
  };

  const executed = collect('send --request --json', captureIo());
  const executedCode = await dispatch(['send', '--request', REQUEST_ID, '--json'], {
    home, adapters, now: NOW, ...executed.sinks,
  });
  assert.equal(executedCode, 0);
  const result = JSON.parse(executed.out());
  assert.equal(result.outcome, 'settled');
  assert.equal('raw' in result, false);

  const plain = collect('send confirm', captureIo());
  assert.equal(await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '3',
  ], { home, adapters, now: NOW, ...plain.sinks }), 11);
  assert.match(plain.out(), /^approval required$/m);

  const approve = collect('approve', captureIo());
  assert.equal(await dispatch(['approve', SECOND_REQUEST_ID], {
    home, adapters, now: NOW, stdin: ttyStdin('2\n'), ...approve.sinks,
  }), 0);
  assert.match(approve.out(), new RegExp(`^request: ${SECOND_REQUEST_ID}$`, 'm'));
  plantCanary(home, SECOND_REQUEST_ID);

  for (const argv of [['pending'], ['pending', '--json'], ['history'], ['history', '--json']]) {
    const io = collect(argv.join(' '), captureIo());
    assert.equal(await dispatch(argv, {
      home, adapters, now: NOW, ...io.sinks,
    }), 0);
  }

  for (const argv of [['status', result.hash], ['status', result.hash, '--json']]) {
    const io = collect(argv.join(' '), captureIo());
    assert.equal(await dispatch(argv, {
      home, adapters, now: NOW, ...io.sinks,
    }), 0);
  }

  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 1);
  assert.equal(readFileSync(ledgerPath(home), 'utf8').includes(RAW_CANARY), true);
  assert.equal(readFileSync(clusterKeyPath(home, 'testnet', 'solana'), 'utf8'), KEY_CANARY);
  assert.equal(
    readFileSync(pendingPath(home, SECOND_REQUEST_ID), 'utf8').includes(PENDING_CANARY),
    true,
  );

  for (const channel of channels) {
    for (const [name, canary] of [
      ['key hex', KEY_CANARY], ['raw', RAW_CANARY], ['pending', PENDING_CANARY],
    ]) {
      assert.equal(channel.out().includes(canary), false, `${channel.label} stdout leaked ${name}`);
      assert.equal(channel.err().includes(canary), false, `${channel.label} stderr leaked ${name}`);
    }
  }
});
