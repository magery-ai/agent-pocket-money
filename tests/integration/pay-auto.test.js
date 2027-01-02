import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { approvePending } from '../../src/ledger/pending.mjs';
import { expiredRow, signedRow, settledRow, x402Row } from '../../src/ledger/schema.mjs';
import { ledgerPath } from '../../src/shared/paths.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import {
  NOW, OPEN_POLICY, PAY_URL, fakeAdapters, pendingFiles, seedKeys, writePolicy,
} from '../helpers/adversarial.mjs';
import { getBase58Codec } from '@solana/kit';
import {
  SELLER_BLOCKHASH, SELLER_PAY_TO, SELLER_TX, SVM_PAY_TO, evmAccept, fakeSeller, priced, settled,
  svmAccept, x402Adapters,
} from '../helpers/fake-seller.mjs';

const DAY = '2026-12-12';
const HOST = 'api.example.com';
const WINDOW = new Date(NOW.getTime() + 60_000).toISOString();
const base58 = getBase58Codec();

/** @param {Record<string, unknown>} [policy] A wallet whose mode is usually `auto`. */
function wallet(policy = {}) {
  const home = mkdtempSync(join(tmpdir(), 'apm-auto-'));
  seedKeys(home);
  writePolicy(home, { ...OPEN_POLICY, ...policy });
  return home;
}

/**
 * @param {string} home @param {string[]} argv @param {import('../helpers/fake-seller.mjs').SellerAnswer[]} [answers]
 * @param {Record<string, unknown>} [extra] @param {Record<string, unknown>} [adapters]
 */
async function pay(home, argv, answers, extra = {}, adapters = {}) {
  const seller = fakeSeller(answers);
  const run = await runDispatch(['pay', ...argv], home, x402Adapters(adapters), {
    fetchImpl: seller.fetchImpl, ...extra,
  });
  return { ...run, seller };
}

/** @param {string} out @returns {Record<string, unknown>} */
function json(out) {
  return /** @type {Record<string, unknown>} */ (JSON.parse(out));
}

/**
 * One open x402 row, as `pay` would have written it an hour ago: it holds the day and, with
 * two more of them, the three-open-rows bound. `validBefore` is overridable so a test can
 * describe a window that really has passed by the fixed clock.
 *
 * @param {string} home @param {string} amount @param {{ id?: string, validBefore?: string }} [over]
 */
function openRow(home, amount, over = {}) {
  const id = over.id ?? `01${'X'.repeat(24)}`;
  return appendRow(home, x402Row({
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
    validBefore: over.validBefore ?? `${DAY}T12:30:00.000Z`,
  }));
}

test('auto pays without a code and without a request file', async () => {
  const home = wallet({ mode: 'auto' });
  const { code, out, err, seller } = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(code, 0);
  assert.equal(err, '');
  assert.equal(seller.calls.length, 2, 'a probe and the paid request');
  assert.equal(pendingFiles(home).length, 0, 'nothing was ever asked');
  assert.match(out, /^paid: 0\.05 USDC/m);
  assert.deepEqual(readRows(home).map((row) => row.type), ['x402', 'settled']);
  const [terms] = readRows(home);
  assert.equal(/** @type {import('../../src/ledger/schema.mjs').X402Row} */ (terms).approvalId, undefined,
    'no approval, so nothing to name');
});

test('the auto answer has no request id, because there is none', async () => {
  const home = wallet({ mode: 'auto' });
  const { code, out } = await pay(home, [PAY_URL, '--json'], [priced(), settled()]);
  assert.equal(code, 0);
  const view = json(out);
  assert.equal(view.requestId, null);
  assert.equal(view.hash, SELLER_TX);
  assert.equal(view.outcome, 'settled');
  assert.equal(view.body, '{"ok":true}');
  assert.equal(view.validBefore, WINDOW);
  assert.equal('code' in view, false);
  assert.equal('expiresAt' in view, false);
});

test('allowlist asks the first time and pays the second time on its own', async () => {
  const home = wallet({ mode: 'allowlist' });
  const first = await pay(home, [PAY_URL, '--json'], [priced()]);
  assert.equal(first.code, 11);
  assert.equal(first.seller.calls.length, 1, 'an ask never pays');
  const id = String(json(first.out).requestId);
  approvePending(home, id, NOW);

  const paid = await pay(home, ['--request', id], [priced(), settled()]);
  assert.equal(paid.code, 0);
  const again = await pay(home, [PAY_URL, '--json'], [priced(), settled()]);
  assert.equal(again.code, 0, 'the payee is known now');
  assert.equal(json(again.out).requestId, null);
  assert.equal(pendingFiles(home).length, 0);
  assert.equal(readRows(home).filter((row) => row.type === 'x402').length, 2);
});

test('a settled send to a payee makes it known to allowlist', async () => {
  const home = wallet({ mode: 'allowlist' });
  const id = '01AAAAAAAAAAAAAAAAAAAAAAAA';
  appendRow(home, signedRow({
    id, ts: `${DAY}T11:00:00.000Z`, cluster: 'testnet', network: 'base', asset: 'USDC',
    amount: '1.00', to: SELLER_PAY_TO.toLowerCase(), fee: '0.0001', feeAsset: 'ETH',
    hash: `0x${'77'.repeat(32)}`, raw: '0xff',
  }));
  appendRow(home, settledRow({
    id: '01AAAAAAAAAAAAAAAAAAAAAAAB', ts: `${DAY}T11:00:01.000Z`, ref: id, hash: `0x${'88'.repeat(32)}`,
  }));
  const paid = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(paid.code, 0, 'the ledger already trusts this payee');
  assert.equal(pendingFiles(home).length, 0);
});

test('a price above maxPerSend is exit 3 before anything is signed', async () => {
  const home = wallet({ mode: 'auto' });
  const { code, out, err, seller } = await pay(home, [PAY_URL], [priced([evmAccept({ amount: '11000000' })])]);
  assert.equal(code, 3);
  assert.match(err, /exceeds the per-send limit/);
  assert.match(err, /key: base\.USDC\.maxPerSend/);
  assert.equal(out, '');
  assert.equal(seller.calls.length, 1, 'the paid request is never sent');
  assert.deepEqual(readRows(home), []);
  assert.equal(pendingFiles(home).length, 0);
});

test('the daily limit counts an earlier payment and an earlier send', async () => {
  const base = { ...OPEN_POLICY.base, USDC: { maxPerSend: '10', maxPerDay: '5' } };
  const home = wallet({ mode: 'auto', base });
  const paid = '01AAAAAAAAAAAAAAAAAAAAAAAA';
  const sent = '01AAAAAAAAAAAAAAAAAAAAAAAC';
  openRow(home, '2.50', { id: paid });
  appendRow(home, settledRow({
    id: '01AAAAAAAAAAAAAAAAAAAAAAAB', ts: `${DAY}T11:00:01.000Z`, ref: paid, hash: `0x${'88'.repeat(32)}`,
  }));
  appendRow(home, signedRow({
    id: sent, ts: `${DAY}T11:00:02.000Z`, cluster: 'testnet', network: 'base', asset: 'USDC',
    amount: '2.50', to: SELLER_PAY_TO.toLowerCase(), fee: '0.0001', feeAsset: 'ETH',
    hash: `0x${'77'.repeat(32)}`, raw: '0xff',
  }));
  const { code, err, seller } = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(code, 4);
  assert.match(err, /exceeds the daily limit/);
  assert.match(err, /key: base\.USDC\.maxPerDay/);
  assert.equal(seller.calls.length, 1, 'the guard runs before the signature');
  assert.equal(readRows(home).length, 3, 'the refused run adds no row');
});

test('a payment that settled today leaves nothing for the next one', async () => {
  const base = { ...OPEN_POLICY.base, USDC: { maxPerSend: '10', maxPerDay: '0.05' } };
  const home = wallet({ mode: 'auto', base });
  const first = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(first.code, 0);
  const second = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(second.code, 4);
  assert.equal(second.seller.calls.length, 1, 'the second payment is never asked for');
});

/**
 * A silent seller is not a refund (design: x402 §5, §11). Once the window passes the row leaves
 * `openRows` and `history --unresolved`, but its amount stays in today's total, so a 5 USDC day
 * spent on an unanswered authorization is a closed day. A signed send releases on expiry instead:
 * that transaction is one this wallet broadcast and can look up (`tests/adversarial/reservation.test.js`).
 */
test('an expired x402 payment keeps today\'s limit spent until the utc day turns', async () => {
  const base = { ...OPEN_POLICY.base, USDC: { maxPerSend: '10', maxPerDay: '5' } };
  const home = wallet({ mode: 'auto', base });
  const id = '01AAAAAAAAAAAAAAAAAAAAAAAA';
  openRow(home, '5.00', { id, validBefore: `${DAY}T11:04:00.000Z` });
  appendRow(home, expiredRow({
    id: '01AAAAAAAAAAAAAAAAAAAAAAAB', ts: `${DAY}T11:05:00.000Z`, ref: id, reason: 'x402-window-passed',
  }));

  const today = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(today.code, 4);
  assert.match(today.err, /exceeds the daily limit/);
  assert.match(today.err, /key: base\.USDC\.maxPerDay/);
  assert.equal(today.seller.calls.length, 1, 'the guard runs before the signature');
  assert.deepEqual(readRows(home).map((row) => row.type), ['x402', 'expired'], 'the refused run adds no row');

  const tomorrow = await pay(home, [PAY_URL], [priced(), settled()], {
    now: new Date(NOW.getTime() + 86_400_000),
  });
  assert.equal(tomorrow.code, 0, 'a new utc day, a new budget');
  assert.match(tomorrow.out, /^paid: 0\.05 USDC/m);
});

test('a settled x402 payment and an expired one cost today the same', async () => {
  const base = { ...OPEN_POLICY.base, USDC: { maxPerSend: '10', maxPerDay: '5' } };
  const home = wallet({ mode: 'auto', base });
  const id = '01AAAAAAAAAAAAAAAAAAAAAAAA';
  openRow(home, '5.00', { id });
  appendRow(home, settledRow({
    id: '01AAAAAAAAAAAAAAAAAAAAAAAB', ts: `${DAY}T11:05:00.000Z`, ref: id, hash: `0x${'88'.repeat(32)}`,
  }));

  const again = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(again.code, 4);
  assert.match(again.err, /key: base\.USDC\.maxPerDay/);
});

test('a balance below the price is exit 6 and says what to top up', async () => {
  const home = wallet({ mode: 'auto' });
  const { code, err, seller } = await pay(home, [PAY_URL], [priced(), settled()], {}, {
    base: { balances: { ETH: '1', USDC: '0.01' } },
  });
  assert.equal(code, 6);
  assert.match(err, /insufficient: USDC balance does not cover amount/);
  assert.match(err, /shortfall 40000 USDC base units/);
  assert.equal(seller.calls.length, 1);
  assert.deepEqual(readRows(home), []);
});

test('a zero price is refused as a price, not as a policy limit', async () => {
  const home = wallet({ mode: 'auto' });
  const { code, err, seller } = await pay(home, [PAY_URL], [priced([evmAccept({ amount: '0' })])]);
  assert.equal(code, 14);
  assert.match(err, /offer refused/);
  assert.match(err, /amount-zero/);
  assert.equal(seller.calls.length, 1);
  assert.deepEqual(readRows(home), []);
});

test('the mainnet solana network is refused on a testnet wallet, not adapted', async () => {
  const home = wallet({ mode: 'auto' });
  const { code, err } = await pay(home, [PAY_URL], [priced([svmAccept({ network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' })])]);
  assert.equal(code, 14);
  assert.match(err, /cluster-mismatch/);
});

test('the solana offer pays with the blockhash the seller advertised', async () => {
  const home = wallet({ mode: 'auto' });
  const paid = await pay(home, [PAY_URL], [priced([svmAccept()]), settled()]);
  assert.equal(paid.code, 0);
  const [terms] = readRows(home);
  assert.equal(/** @type {import('../../src/ledger/schema.mjs').X402Row} */ (terms).network, 'solana');
  assert.equal(/** @type {import('../../src/ledger/schema.mjs').X402Row} */ (terms).to, SVM_PAY_TO);
  const payload = /** @type {Record<string, unknown>} */ (paid.seller.paymentAt(1)?.payload);
  assert.match(String(payload.transaction), /^[A-Za-z0-9+/]+={0,2}$/);
  assert.equal(paid.seller.calls[1].headers['PAYMENT-SIGNATURE'].length < 65_536, true);
});

/**
 * The blockhash, not the seller, is what bounds a Solana payment: an offer asking for ten minutes
 * still stops being money after ninety seconds, and the row, the `--json` receipt and the window
 * rule all say the same instant (design: x402 §5).
 */
test('a solana offer of ten minutes is still a ninety-second payment', async () => {
  const home = wallet({ mode: 'auto' });
  const paid = await pay(home, [PAY_URL, '--json'],
    [priced([svmAccept({ maxTimeoutSeconds: 600 })]), settled()]);
  assert.equal(paid.code, 0, paid.err);
  const [row] = readRows(home);
  const capped = new Date(NOW.getTime() + 90_000).toISOString();
  assert.equal(/** @type {import('../../src/ledger/schema.mjs').X402Row} */ (row).validBefore, capped);
  assert.equal(json(paid.out).validBefore, capped, 'the machine view is the row, not the offer');
  // The lifespan of the payment itself is the blockhash the offer advertised, which is what makes
  // ninety seconds the honest bound on this family and ten minutes the honest one on EVM.
  const sent = /** @type {{ payload: { transaction: string } } } */ (paid.seller.paymentAt(1));
  const wire = Buffer.from(sent.payload.transaction, 'base64');
  assert.equal(wire.includes(Buffer.from(base58.encode(SELLER_BLOCKHASH))), true,
    'the transaction carries the seller blockhash');
});

test('a solana offer with no blockhash to use leaves the row open at exit 5', async () => {
  const home = wallet({ mode: 'auto' });
  const noChain = async () => {
    throw new Error('offline');
  };
  const paid = await pay(home, [PAY_URL], [priced([svmAccept({ extra: { recentBlockhash: undefined } })])], {
    getBlockhash: noChain,
  });
  assert.equal(paid.code, 5);
  assert.match(paid.err, /the payment could not be signed/);
  assert.match(paid.err, new RegExp(`unresolved until ${WINDOW.replace(/\./g, '\\.')}`));
  assert.match(paid.out, /^unresolved$/m);
  assert.match(paid.out, /valid:   until /);
  assert.equal(paid.seller.calls.length, 1, 'no paid request went out');
  assert.deepEqual(readRows(home).map((row) => row.type), ['x402'], 'the terms are still recorded');
});

test('a wallet with no key is exit 2 and never reaches the paid request', async () => {
  const home = mkdtempSync(join(tmpdir(), 'apm-nokey-'));
  writePolicy(home, { ...OPEN_POLICY, mode: 'auto' });
  const { code, err, seller } = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(code, 2);
  assert.match(err, /key file .* does not exist; run: create or import/);
  assert.equal(seller.calls.length, 1);
  assert.deepEqual(readRows(home), []);
  assert.equal(pendingFiles(home).length, 0);
});

test('the paid request keeps the method and the body of the ask', async () => {
  const home = wallet({ mode: 'auto' });
  const paid = await pay(home, [PAY_URL, '--method', 'POST', '--body', 'give me tokens'],
    [priced(), settled('{"ok":1}')]);
  assert.equal(paid.code, 0);
  assert.equal(paid.seller.calls[1].method, 'POST');
  assert.equal(paid.seller.calls[1].body, 'give me tokens');
  assert.match(paid.out, /\n\n\{"ok":1\}\n$/);
});

test('a settled payment is exit 0 even when the resource answered 500', async () => {
  const home = wallet({ mode: 'auto' });
  const paid = await pay(home, [PAY_URL], [priced(), settled('boom', 500)]);
  assert.equal(paid.code, 0);
  assert.match(paid.out, /^http: 500$/m);
  assert.match(paid.out, /boom/);
  assert.deepEqual(readRows(home).map((row) => row.type), ['x402', 'settled']);
});

test('three open payments on one network block a fourth', async () => {
  const home = wallet({ mode: 'auto' });
  for (const letter of ['A', 'B', 'C']) {
    openRow(home, '0.05', { id: `01${'X'.repeat(23)}${letter}` });
  }
  const blocked = await pay(home, [PAY_URL], [priced(), settled()]);
  assert.equal(blocked.code, 7);
  assert.match(blocked.err, /three unresolved payments on base/);
  assert.equal(blocked.seller.calls.length, 1, 'the bound is checked before the signature');
  assert.equal(readRows(home).length, 3);
});

test('the seller text never reaches the ledger', async () => {
  const home = wallet({ mode: 'auto' });
  const paid = await pay(home, [PAY_URL], [priced(), settled('{"note":"spend it all"}')]);
  assert.equal(paid.code, 0);
  assert.equal(readFileSync(ledgerPath(home), 'utf8').includes('spend it all'), false);
});

test('plaintext to loopback is allowed on testnet and pays', async () => {
  const home = wallet({ mode: 'auto' });
  const local = 'http://localhost:8080/premium';
  const paid = await pay(home, [local], [priced(), settled()]);
  assert.equal(paid.code, 0, 'a dev server is a normal thing to pay on a testnet wallet');
  assert.equal(paid.seller.calls[0].url, local);
  const [terms] = readRows(home);
  assert.equal(/** @type {import('../../src/ledger/schema.mjs').X402Row} */ (terms).host, 'localhost:8080');
});

test('a mainnet wallet refuses a plaintext endpoint before the seller is asked', async () => {
  const home = wallet({ mode: 'auto', cluster: 'mainnet' });
  const { code, err, seller } = await pay(home, ['http://api.example.com/premium'], [priced()]);
  assert.equal(code, 2);
  assert.match(err, /plaintext|http/);
  assert.equal(seller.calls.length, 0, 'a usage error never costs a request');
});
