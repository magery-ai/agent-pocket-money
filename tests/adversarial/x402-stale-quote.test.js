import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { approvePending } from '../../src/ledger/pending.mjs';
import { settledRow, x402Row } from '../../src/ledger/schema.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { loadPolicy } from '../../src/policy/load.mjs';
import { executePay } from '../../src/ops/pay-execute.mjs';
import { quotePay } from '../../src/ops/pay-quote.mjs';
import { PolicyDenied } from '../../src/shared/errors.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import {
  NOW, OPEN_POLICY, PAY_URL, REQUEST_ID, seedKeys, writePolicy,
} from '../helpers/adversarial.mjs';
import { SELLER_PAY_TO, fakeSeller, priced, settled, x402Adapters } from '../helpers/fake-seller.mjs';

/**
 * A quote is read before the wallet's lock is taken, and an approval can sit for an hour.
 * These runs make that gap concrete: the day fills up, or the mode changes, between the
 * offer being priced and the signature — and the money guard that matters is the one
 * inside the lock.
 *
 * The first two cases are the whole point: with the guard moved back out of
 * `executePay`, the day case signs and sends the payment anyway (it comes back as exit
 * `5`, money gone, row open) and the balance case does the same. The third case would
 * pass either way through this entry point, because `pay --request` has always read the
 * policy under the lock; it is here because the execution path no longer accepts a
 * policy from its caller at all, so no caller can hand in a stale one, and this is the
 * run that says what a stale one would have meant.
 */

const DAY = '2026-12-12';
const HOST = 'api.example.com';
/** @type {{ url: string, host: string, method: 'GET' }} */
const TARGET = { url: PAY_URL, host: HOST, method: 'GET' };

function home_() {
  return mkdtempSync(join(tmpdir(), 'apm-stale-'));
}

/**
 * One payment that already went out today, as `pay` would have left it: an x402 terms row
 * plus its settled resolution. Two rows, because that is what the fold counts.
 *
 * @param {string} home @param {string} amount @param {string} id
 */
function spentToday(home, amount, id) {
  appendRow(home, x402Row({
    id,
    ts: `${DAY}T11:00:00.000Z`,
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount,
    to: SELLER_PAY_TO.toLowerCase(),
    fee: '0',
    feeAsset: 'ETH',
    host: HOST,
    url: PAY_URL,
    validBefore: `${DAY}T12:30:00.000Z`,
  }));
  appendRow(home, settledRow({
    id: `${id.slice(0, 24)}BB`, ts: `${DAY}T11:00:01.000Z`, ref: id, hash: `0x${'99'.repeat(32)}`,
  }));
}

test('a quote that fit the day is refused once the day fills, before anything is signed', async () => {
  const home = home_();
  const adapters = x402Adapters();
  writePolicy(home, { ...OPEN_POLICY, mode: 'auto' });
  seedKeys(home);
  const seller = fakeSeller([priced()]);

  // The first half of a real `pay`: probe, select, guard. This passes — 0.05 of 100.
  const quote = await quotePay({
    home, policy: loadPolicy(home), target: TARGET, cluster: 'testnet', adapters, now: NOW,
    fetchImpl: seller.fetchImpl,
  });

  // Then the hour passes, and another path spends the rest of the day.
  spentToday(home, '99.99', '01AAAAAAAAAAAAAAAAAAAAAAAA');
  const before = readRows(home).length;
  const signed = adapters.base.calls.buildAndSign;

  const error = await executePay({
    home, cluster: 'testnet', adapters, fetchImpl: seller.fetchImpl, now: NOW, quote, target: TARGET,
  }).then(() => null, (caught) => caught);

  assert.ok(error instanceof PolicyDenied, `the guard refused, not the seller: ${error}`);
  assert.equal(exitCodeFor(error), 4);
  assert.match(error.message, /base\.USDC\.maxPerDay/);
  assert.equal(adapters.base.calls.buildAndSign, signed, 'nothing was signed on the way to saying so');
  assert.equal(readRows(home).length, before, 'and nothing was appended');
  assert.equal(seller.calls.length, 1, 'the seller is not probed a second time for a refusal');
  rmSync(home, { recursive: true, force: true });
});

test('a balance that went missing after the quote is exit 6 under the lock', async () => {
  const home = home_();
  writePolicy(home, { ...OPEN_POLICY, mode: 'auto' });
  seedKeys(home);
  const seller = fakeSeller([priced()]);
  const adapters = x402Adapters();
  const quote = await quotePay({
    home, policy: loadPolicy(home), target: TARGET, cluster: 'testnet', adapters, now: NOW,
    fetchImpl: seller.fetchImpl,
  });
  spentToday(home, '0.01', '01AAAAAAAAAAAAAAAAAAAAAAAA');
  const drained = x402Adapters({ base: { network: 'base', balances: { ETH: '1', USDC: '0.04' } } });

  const error = await executePay({
    home, cluster: 'testnet', adapters: drained, fetchImpl: seller.fetchImpl, now: NOW, quote, target: TARGET,
  }).then(() => null, (caught) => caught);

  assert.equal(exitCodeFor(error), 6, `the balance read is the one under the lock: ${error?.message}`);
  assert.equal(drained.base.calls.buildAndSign, 0, 'nothing is signed against a balance it cannot see');
  assert.equal(seller.calls.length, 1, 'and the refusal costs no second probe');
  rmSync(home, { recursive: true, force: true });
});

test('a mode that turned restrictive after the approval stops the payment', async () => {
  const home = home_();
  writePolicy(home, { ...OPEN_POLICY, mode: 'allowlist' });
  seedKeys(home);
  const adapters = x402Adapters();
  const seller = fakeSeller([priced()]);

  // Unknown payee in `allowlist`: one request, approved while the file still says allowlist.
  const ask = await runDispatch(['pay', PAY_URL], home, adapters, { fetchImpl: seller.fetchImpl });
  assert.equal(ask.code, 11, ask.err);
  const id = /request:\s+(\S+)/.exec(ask.out)?.[1] ?? REQUEST_ID;
  approvePending(home, id, NOW);
  writePolicy(home, { ...OPEN_POLICY, mode: 'confirm' });

  const paid = await runDispatch(['pay', '--request', id], home, adapters, {
    fetchImpl: fakeSeller([priced(), settled()]).fetchImpl,
  });
  assert.equal(paid.code, 12, 'the policy read under the lock is the live one');
  assert.match(paid.err, /confirm|mode/i);
  assert.equal(readRows(home).filter((row) => row.type === 'x402').length, 0, 'nothing was paid');
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(seller.calls.length, 1, 'a mode that no longer pays asks nobody');
  rmSync(home, { recursive: true, force: true });
});
