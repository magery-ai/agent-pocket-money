import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readRows } from '../../src/ledger/append.mjs';
import { ledgerPath } from '../../src/shared/paths.mjs';
import {
  AUTO_POLICY,
  BASE_TO,
  OPEN_POLICY,
  SOL_TO,
  fakeAdapters,
  pendingFiles,
  ttyStdin,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

test('e2e send: confirm request, dedupe, approve, execute, status, history, auto', async (t) => {
  const home = makeHome('agent-pocket-money-e2e-');
  t.after(() => removeHome(home));
  const adapters = fakeAdapters();

  const created = await runDispatch(['create'], home, adapters);
  assert.equal(created.code, 0);
  writePolicy(home, OPEN_POLICY);

  const requested = await runDispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2',
  ], home, adapters);
  assert.equal(requested.code, 11);
  assert.equal(requested.err, '');
  assert.match(requested.out, /^approval required$/m);
  const requestId = /** @type {string} */ (/^request: (\S+)$/m.exec(requested.out)?.[1]);
  assert.match(requestId, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.equal(pendingFiles(home).length, 1);

  const duplicate = await runDispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2.00',
  ], home, adapters);
  assert.equal(duplicate.code, 11);
  assert.match(duplicate.out, /^existing request reused$/m);
  assert.match(duplicate.out, new RegExp(`^request: ${requestId}$`, 'm'));
  assert.equal(pendingFiles(home).length, 1);

  const approved = await runDispatch(['approve', requestId], home, adapters, {
    stdin: ttyStdin('2\n'),
  });
  assert.equal(approved.code, 0);
  assert.match(approved.out, new RegExp(`^request: ${requestId}$`, 'm'));
  assert.match(approved.out, /^type the amount to approve: approved /m);
  assert.match(approved.out, new RegExp(`approved ${requestId}\\n`));

  const executed = await runDispatch(['send', '--request', requestId, '--json'], home, adapters);
  assert.equal(executed.code, 0);
  assert.equal(executed.err, '');
  const settled = JSON.parse(executed.out);
  assert.equal(settled.mode, 'confirm');
  assert.equal(settled.requestId, requestId);
  assert.equal(settled.outcome, 'settled');
  assert.equal(settled.network, 'base');
  assert.equal(settled.asset, 'USDC');
  assert.equal(settled.amount, '2');
  assert.equal(settled.feeAsset, 'ETH');
  assert.equal(typeof settled.hash, 'string');
  assert.equal('raw' in settled, false);
  assert.deepEqual(pendingFiles(home), []);

  const status = await runDispatch(['status', settled.hash, '--json'], home, adapters);
  assert.equal(status.code, 0);
  assert.deepEqual(JSON.parse(status.out), {
    hash: settled.hash, cluster: 'testnet', network: 'base', outcome: 'settled',
  });

  const history = await runDispatch(['history', '--json'], home, adapters);
  assert.equal(history.code, 0);
  const rows = /** @type {Array<{ type: string, approvalId?: string, amount?: string, to?: string } & Record<string, unknown>> } */ (JSON.parse(history.out).rows);
  assert.deepEqual(rows.map((row) => row.type), ['signed', 'settled']);
  assert.equal(rows.some((row) => 'raw' in row), false);
  assert.equal(rows[0].approvalId, requestId);
  assert.equal(rows[0].amount, '2');
  assert.equal(rows[0].to, BASE_TO);

  writePolicy(home, AUTO_POLICY);
  const auto = await runDispatch([
    'send', '--network', 'solana', '--asset', 'USDC', '--to', SOL_TO, '--amount', '1.25', '--json',
  ], home, adapters);
  assert.equal(auto.code, 0);
  assert.equal(auto.err, '');
  const autoResult = JSON.parse(auto.out);
  assert.equal(autoResult.mode, 'auto');
  assert.equal(autoResult.requestId, null);
  assert.equal(autoResult.outcome, 'settled');
  assert.equal(autoResult.feeAsset, 'SOL');
  assert.equal(readRows(home).filter((row) => row.type === 'signed').length, 2);
  assert.deepEqual(pendingFiles(home), []);

  const afterSpend = await runDispatch(['balance', '--json'], home, adapters);
  assert.equal(afterSpend.code, 0);
  const spent = /** @type {{ networks: Array<{ assets: Array<{ symbol: string, remainingToday: string }> }> }} */ (JSON.parse(afterSpend.out));
  const solanaUsdc = spent.networks[0].assets.find((asset) => asset.symbol === 'USDC');
  const baseUsdc = spent.networks[1].assets.find((asset) => asset.symbol === 'USDC');
  assert.ok(solanaUsdc);
  assert.ok(baseUsdc);
  assert.equal(solanaUsdc.remainingToday, '98.75');
  assert.equal(baseUsdc.remainingToday, '98');

  const again = await runDispatch(['create'], home, adapters);
  assert.equal(again.code, 2);
  assert.match(again.err, /already exists; create refuses to overwrite/);
  assert.equal(again.out, '');
  assert.equal(readFileSync(ledgerPath(home), 'utf8').length > 0, true);
});
