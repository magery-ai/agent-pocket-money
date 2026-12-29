import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRows } from '../../src/ledger/append.mjs';
import { ledgerPath, policyPath, clusterKeyPath } from '../../src/shared/paths.mjs';
import { readKeyFile } from '../../src/wallet/keys.mjs';
import {
  NOW,
  OPEN_POLICY,
  fakeAdapters,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

test('e2e wallet: create, closed and edited policy, receive, balance, install, uninstall', async (t) => {
  const home = makeHome('agent-pocket-money-e2e-');
  t.after(() => removeHome(home));
  const userHome = mkdtempSync(join(tmpdir(), 'agent-pocket-money-e2e-user-'));
  t.after(() => rmSync(userHome, { recursive: true, force: true }));
  const adapters = fakeAdapters();

  const created = await runDispatch(['create'], home, adapters);
  assert.equal(created.code, 0);
  assert.equal(created.err, '');
  assert.match(created.out, /^solana \(devnet\): {2}\S+$/m);
  assert.match(created.out, /^base {3}\(sepolia\): \S+$/m);
  assert.match(created.out, new RegExp(`^policy: ${policyPath(home)}$`, 'm'));
  assert.match(created.out, /^mode: {3}confirm \(closed until the limits are set\)$/m);
  assert.match(created.out, /chmod 0444/);
  assert.equal(statSync(policyPath(home)).mode & 0o777, 0o444);
  assert.equal(existsSync(ledgerPath(home)), true);
  assert.equal(readRows(home).length, 0);

  const closed = await runDispatch(['policy', '--json'], home, adapters);
  assert.equal(closed.code, 0);
  assert.equal(JSON.parse(closed.out).mode, 'confirm');
  assert.equal(JSON.parse(closed.out).limits.solana.USDC.maxPerDay, '0');

  writePolicy(home, OPEN_POLICY);
  const opened = await runDispatch(['policy', '--json'], home, adapters);
  assert.equal(opened.code, 0);
  const policy = JSON.parse(opened.out);
  assert.equal(policy.mode, 'confirm');
  assert.deepEqual(policy.limits.base.USDC, { maxPerSend: '10', maxPerDay: '100' });
  assert.deepEqual(policy.remainingToday.base.USDC, '100');

  const solanaAddress = adapters.solana.addressOf(readKeyFile(clusterKeyPath(home, 'testnet', 'solana')));
  const receive = await runDispatch(['receive', '--network', 'solana'], home, adapters);
  assert.equal(receive.code, 0);
  assert.equal(receive.out, `solana (devnet): ${solanaAddress}\n`);

  const balance = await runDispatch(['balance', '--json'], home, adapters);
  assert.equal(balance.code, 0);
  const balances = /** @type {{ networks: Array<{ network: string, assets: Array<{ symbol: string, balance: string, remainingToday: string }> }> }} */ (JSON.parse(balance.out));
  assert.deepEqual(balances.networks.map((network) => network.network), ['solana', 'base']);
  const baseAssets = balances.networks[1].assets;
  assert.deepEqual(
    baseAssets.map((asset) => [asset.symbol, asset.balance, asset.remainingToday]),
    [['ETH', '1', '10'], ['USDC', '100', '100']],
  );

  const installed = await runDispatch(['install', '--agent', 'claude'], home, adapters, { userHome });
  assert.equal(installed.code, 0);
  assert.match(installed.out, /^installed: claude$/m);
  assert.match(installed.out, /^next: {6}agent-pocket-money create$/m);
  const skill = join(userHome, '.claude', 'skills', 'agent-pocket-money', 'SKILL.md');
  assert.equal(existsSync(skill), true);
  assert.equal(statSync(skill).mode & 0o777, 0o644);

  const uninstalled = await runDispatch(['uninstall', '--agent', 'claude'], home, adapters, { userHome });
  assert.equal(uninstalled.code, 0);
  assert.match(uninstalled.out, /^removed: .*SKILL\.md$/m);
  assert.equal(existsSync(skill), false);
});
