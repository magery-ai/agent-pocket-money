import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { readRows } from '../../src/ledger/append.mjs';
import { approvePending, createPending } from '../../src/ledger/pending.mjs';
import { ledgerPath, lockPath } from '../../src/shared/paths.mjs';
import {
  BASE_TO,
  NOW,
  OPEN_POLICY,
  REQUEST_ID,
  SOL_TO,
  captureIo,
  fakeAdapters,
  pendingFiles,
  seedKeys,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

test('the global lock lets one send win, the loser exits 10, and the pending is consumed', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  createPending(home, {
    id: REQUEST_ID,
    now: NOW,
    intent: { cluster: 'testnet', network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1' },
    feeEstimate: '0.000005',
    feeAsset: 'SOL',
    policyMode: 'confirm',
  });
  approvePending(home, REQUEST_ID, NOW);

  /** @type {() => void} */ let releaseBroadcast = () => {};
  /** @type {() => void} */ let broadcastEntered = () => {};
  const entered = new Promise((resolve) => { broadcastEntered = () => resolve(undefined); });
  const adapters = fakeAdapters({
    solana: {
      status: 'settled',
      broadcast: async () => {
        broadcastEntered();
        await new Promise((resolve) => { releaseBroadcast = () => resolve(undefined); });
      },
    },
    base: { status: 'settled' },
  });

  const winnerIo = captureIo();
  const winner = dispatch(['send', '--request', REQUEST_ID, '--json'], {
    home, adapters, now: NOW, ...winnerIo.sinks,
  });

  await entered;
  assert.equal(existsSync(lockPath(home)), true);
  const bytesBefore = readFileSync(ledgerPath(home));
  // The winner already signed and consumed its pending file before waiting in
  // broadcast, so this snapshot is normally empty; the loser must not change it.
  const pendingBefore = pendingFiles(home);

  const loserIo = captureIo();
  const loserCode = await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2', '--json',
  ], { home, adapters, now: NOW, ...loserIo.sinks });

  assert.equal(loserCode, 10);
  const envelope = JSON.parse(loserIo.out());
  assert.equal(envelope.error.code, 10);
  assert.equal(envelope.error.reason, 'lock-held');
  assert.match(loserIo.err(), /locked/);
  assert.deepEqual(readFileSync(ledgerPath(home)), bytesBefore);
  assert.deepEqual(pendingFiles(home), pendingBefore);
  assert.equal(readRows(home).some((row) => 'network' in row && row.network === 'base'), false);
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);

  releaseBroadcast();
  const winnerCode = await winner;

  assert.equal(winnerCode, 0);
  assert.equal(winnerIo.err(), '');
  const result = JSON.parse(winnerIo.out());
  assert.equal(result.outcome, 'settled');
  assert.equal(result.requestId, REQUEST_ID);
  const rows = readRows(home);
  // The winner executed an approved request, so exactly one signed row exists
  // and that request's pending file is gone: one signed row, pending consumed.
  assert.equal(rows.filter((row) => row.type === 'signed').length, 1);
  assert.equal(rows.filter((row) => row.type === 'signed')[0]?.approvalId, REQUEST_ID);
  assert.equal(rows.filter((row) => row.type === 'settled').length, 1);
  assert.deepEqual(pendingFiles(home), []);
  assert.equal(existsSync(lockPath(home)), false);
  assert.equal(adapters.solana.calls.buildAndSign, 1);
  assert.equal(adapters.solana.calls.broadcast, 1);
  assert.equal(adapters.base.calls.statusOf, 0);
});
