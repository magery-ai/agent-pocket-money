import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, isTerms, knownPayees, spentToday } from '../../src/ledger/fold.mjs';
import { resolve } from '../../src/ledger/resolve.mjs';
import {
  expiredRow, failedRow, revokedRow, settledRow, signedRow, x402Row,
} from '../../src/ledger/schema.mjs';
import { autoSend } from '../../src/ops/send-auto.mjs';
import { revoke } from '../../src/ops/revoke.mjs';
import { listHistory } from '../../src/ops/history.mjs';
import { recordedCluster } from '../../src/ops/status.mjs';
import { confirmAmount } from '../../src/ops/approve-amount.mjs';
import { renderHistoryHuman } from '../../src/cli/render/history.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { InternalError, OpenRows, UsageError } from '../../src/shared/errors.mjs';
import { parseAmount } from '../../src/shared/amount.mjs';
import { writeFileSync } from 'node:fs';
import { clusterKeyPath, policyPath } from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import {
  AUTO_POLICY, BASE_KEY, BASE_TO, NOW, SOLANA_KEY, createBasePending, fakeAdapters,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

/**
 * The `x402` row (design: x402 §5). It is a terms row: money is reserved before a
 * signature exists, and nothing about it is ever looked up on a chain. What this
 * wallet can say about a payment it cannot see is exactly what these rows hold, so
 * the fold, the resolver and the printers must treat them as real money — and the
 * validator must refuse a row this process would never have written.
 */

const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const OTHER = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const RES = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const THIRD = '01ARZ3NDEKTSV4RRFFQ69G5FAY';
const EXPIRED_ID = '01ARZ3NDEKTSV4RRFFQ69G5FBA';
const REVOKED_ID = '01ARZ3NDEKTSV4RRFFQ69G5FBB';
const SELLER = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const MERCHANT = '5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1';
const HOST = 'api.example.com';
const ENDPOINT = 'https://api.example.com/premium';
const WINDOW = '2026-12-12T12:01:30.000Z';
/** @type {{ maxPerSend: bigint, maxPerDay: bigint }} */
const LIMIT = { maxPerSend: 10n * 1_000_000n, maxPerDay: 100n * 1_000_000n };
const USDC = parseAmount('0.05', 6);

/** @param {Record<string, unknown>} [over] */
function fields(over = {}) {
  return {
    id: ID,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '0.05',
    to: SELLER,
    fee: '0',
    feeAsset: 'ETH',
    host: HOST,
    url: ENDPOINT,
    validBefore: WINDOW,
    ...over,
  };
}

/** @param {Record<string, unknown>} [over] */
function terms(over = {}) {
  return x402Row(/** @type {never} */ (fields(over)));
}

/** @param {string} id @param {string} amount @param {string} to */
function sendRow(id, amount, to) {
  return signedRow({
    id, ts: NOW.toISOString(), cluster: 'testnet', network: 'base', asset: 'USDC', amount, to,
    fee: '0', feeAsset: 'ETH', hash: `0xhash-${id}`, raw: '0xraw',
  });
}

test('an open x402 row reserves today\'s limit exactly like an open send', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  appendRow(home, sendRow(OTHER, '0.05', BASE_TO));

  const state = fold(readRows(home), NOW, 'testnet');
  assert.equal(state.stateOf.get(ID), 'open');
  assert.equal(state.openRows.length, 2, 'both kinds are open rows');
  assert.deepEqual(state.byAsset.base.USDC, { settled: 0n, open: USDC * 2n });
  assert.deepEqual(knownPayees(readRows(home), 'testnet', 'base'), new Set([SELLER, BASE_TO]));
});

test('a settled x402 row stops reserving and keeps its amount on its own day', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  appendRow(home, settledRow({ id: RES, ts: NOW.toISOString(), ref: ID, hash: '0xsettled-1' }));

  const state = fold(readRows(home), NOW, 'testnet');
  assert.equal(state.stateOf.get(ID), 'settled');
  assert.equal(state.openRows.length, 0);
  assert.deepEqual(state.byAsset.base.USDC, { settled: USDC, open: 0n });
  assert.equal(knownPayees(readRows(home), 'testnet', 'base').has(SELLER), true,
    'an endpoint that was paid is a known payee');
});

test('failed and revoked release an x402 reservation; expired keeps it spent for the day', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  appendRow(home, terms({ id: OTHER, network: 'solana', feeAsset: 'SOL', to: MERCHANT }));
  appendRow(home, terms({ id: THIRD, network: 'solana', feeAsset: 'SOL', to: MERCHANT }));
  appendRow(home, failedRow({ id: RES, ts: NOW.toISOString(), ref: ID, error: 'settlement-failed' }));
  appendRow(home, expiredRow({
    id: EXPIRED_ID, ts: WINDOW, ref: OTHER, reason: 'x402-window-passed',
  }));
  appendRow(home, revokedRow({
    id: REVOKED_ID, ts: NOW.toISOString(), ref: THIRD, reason: 'manual',
  }));

  const state = fold(readRows(home), NOW, 'testnet');
  assert.equal(state.openRows.length, 0);
  assert.equal(state.stateOf.get(OTHER), 'expired');
  assert.deepEqual(state.byAsset.base.USDC, { settled: 0n, open: 0n }, 'the seller refused, so it is free');
  assert.deepEqual(state.byAsset.solana.USDC, { settled: 0n, open: USDC },
    'a revoked row releases; an expired one may have been redeemed and no chain can be asked');
  assert.deepEqual([...knownPayees(readRows(home), 'testnet', 'base')], [],
    'a payment that did not happen teaches the allowlist nothing');
  assert.deepEqual([...knownPayees(readRows(home), 'testnet', 'solana')], [],
    'money still counted is not trust: an expired row makes no payee known');

  const nextDay = new Date(NOW.getTime() + 86_400_000);
  assert.deepEqual(fold(readRows(home), nextDay, 'testnet').byAsset.solana.USDC,
    { settled: 0n, open: 0n }, 'the utc day ends and the amount is free again');
});

test('resolve never asks a chain about an x402 row and expires it only past its window', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  const adapters = fakeAdapters();

  const before = new Date(NOW.getTime() + 89_000);
  await resolve(home, adapters, before, 'testnet');
  assert.equal(adapters.base.calls.statusOf, 0, 'there is no transaction to look up');
  assert.equal(readRows(home).length, 1, 'the window has not passed');
  assert.equal(fold(readRows(home), before, 'testnet').stateOf.get(ID), 'open');

  const at = new Date(NOW.getTime() + 90_000);
  await resolve(home, adapters, at, 'testnet');
  const rows = readRows(home);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], {
    v: 1, id: rows[1].id, type: 'expired', ts: at.toISOString(), ref: ID, reason: 'x402-window-passed',
  });
  const after = fold(rows, at, 'testnet');
  assert.equal(after.stateOf.get(ID), 'expired');
  assert.deepEqual(after.openRows, [], 'the window passed, so it is no longer an open row');
  assert.deepEqual(after.byAsset.base.USDC, { settled: 0n, open: USDC });
  assert.equal(spentToday(after.byAsset, 'base', 'USDC'), USDC,
    'the expiry is only this client\'s clock, so the amount stays spent for the day');
  assert.equal(spentToday(fold(rows, new Date(at.getTime() + 86_400_000), 'testnet').byAsset, 'base', 'USDC'), 0n,
    'and it is free again once that utc day is over');

  await resolve(home, adapters, new Date(at.getTime() + 60_000), 'testnet');
  assert.equal(readRows(home).length, 2, 'a resolved row is never resolved twice');
  assert.equal(adapters.base.calls.statusOf, 0);
});

test('a resolve pass for another cluster leaves an x402 row open and untouched', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  const adapters = fakeAdapters();
  await resolve(home, adapters, new Date(NOW.getTime() + 3_600_000), 'mainnet');
  assert.equal(readRows(home).length, 1, 'the window passed, but not on this cluster');
  assert.equal(adapters.base.calls.statusOf, 0);
  const other = fold(readRows(home), NOW, 'mainnet');
  assert.equal(other.stateOf.get(ID), 'open');
  assert.deepEqual(other.byAsset.base.USDC, { settled: 0n, open: 0n }, 'it reserves nothing elsewhere');
});

test('status finds an x402 settlement\'s network and cluster through its settled row', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms({ network: 'solana', feeAsset: 'SOL', to: MERCHANT }));
  appendRow(home, settledRow({ id: RES, ts: NOW.toISOString(), ref: ID, hash: '5fKsep3tling' }));
  assert.deepEqual(recordedCluster(home, '5fKsep3tling'), { network: 'solana', cluster: 'testnet' });
  assert.equal(recordedCluster(home, '0xnever-written'), null);
});

test('history prints an x402 resolution as terms, and an open one as unresolved', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  appendRow(home, settledRow({ id: RES, ts: NOW.toISOString(), ref: ID, hash: '0xsettled-1' }));

  const text = renderHistoryHuman(listHistory({ home, cluster: 'testnet', now: NOW }));
  assert.equal(text.includes('-  -  -  -'), false, text);
  assert.match(text, new RegExp(`base  USDC  0\\.05  to ${SELLER}  settled`));

  assert.deepEqual(listHistory({ home, cluster: 'testnet', now: NOW, asset: 'USDC', unresolved: true })
    .rows.map((row) => row.type), [], 'settled, so not unresolved');
  appendRow(home, terms({ id: OTHER }));
  assert.deepEqual(listHistory({ home, cluster: 'testnet', now: NOW, asset: 'USDC', unresolved: true })
    .rows.map((row) => row.type), ['x402']);
});

test('the JSON of an x402 row keeps its terms and carries no signature material', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms({ approvalId: RES }));
  const stored = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (readRows(home)[0]));
  assert.deepEqual(Object.keys(stored).sort(), [
    'amount', 'approvalId', 'asset', 'cluster', 'day', 'fee', 'feeAsset', 'host', 'id', 'network',
    'to', 'ts', 'type', 'url', 'v', 'validBefore',
  ]);
  assert.equal(stored.host, HOST);
  assert.equal(stored.url, ENDPOINT);
  const json = JSON.stringify(listHistory({ home, cluster: 'testnet', now: NOW }).rows);
  assert.equal(json.includes('authorization'), false);
  assert.equal(json.includes('signature'), false);
  assert.equal(json.includes('payload'), false);
});

test('the approve note for an open x402 payment names the window, not a status hash', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  const row = createBasePending(home, { amount: '0.05', approved: true });
  const policy = {
    cluster: 'testnet', mode: 'confirm',
    base: { ETH: LIMIT, USDC: LIMIT }, solana: { SOL: LIMIT, USDC: LIMIT },
  };
  const state = fold([terms(), sendRow(OTHER, '0.1', BASE_TO)], NOW, 'testnet');
  /** @type {string[]} */
  const notes = [];
  await confirmAmount({
    row,
    policy: /** @type {never} */ (policy),
    byAsset: state.byAsset,
    openRows: state.openRows,
    prompt: async (view) => {
      notes.push(...(view.notes ?? []));
      return view.amount;
    },
  });
  assert.deepEqual(notes, [
    `note: 1 unresolved x402 payment holds 0.05 of today's limit; expires ${WINDOW}`,
    `note: 1 unresolved send holds 0.1 of today's limit; run \`status 0xhash-${OTHER}\``,
  ]);
});

test('a row this process would not write is a bug, not a user error', () => {
  const broken = [
    { asset: 'SOL', feeAsset: 'ETH' },
    { network: 'solana', feeAsset: 'ETH' },
    { fee: '0.0001' },
    { feeAsset: 'USDC' },
    { amount: '0' },
    { host: '' },
    { url: '' },
    { url: 'https://other.test/premium' },
    { host: 'other.test' , url: 'https://api.example.com/premium' },
    { validBefore: '2026-12-12T12:01:30Z' },
    { validBefore: NOW.toISOString() },
    { validBefore: String(Date.parse(WINDOW) / 1000) },
    { validBefore: undefined },
    { day: '2026-12-13' },
  ];
  for (const over of broken) {
    let field;
    try {
      x402Row(/** @type {never} */ (fields(over)));
      assert.fail(`accepted ${JSON.stringify(over)}`);
    } catch (error) {
      assert.ok(error instanceof InternalError, `${JSON.stringify(over)}: ${String(error)}`);
      field = /** @type {InternalError} */ (error).detail?.field;
    }
    assert.equal(typeof field, 'string', `refused by field: ${JSON.stringify(over)}`);
  }
});

test('the three-open-row bound counts an x402 payment together with the sends', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), SOLANA_KEY);
  writeKeyFile(clusterKeyPath(home, 'testnet', 'base'), BASE_KEY);
  writeFileSync(policyPath(home), `${JSON.stringify(AUTO_POLICY, null, 2)}\n`);
  appendRow(home, terms());
  appendRow(home, terms({ id: OTHER, url: 'https://api.example.com/other' }));
  appendRow(home, sendRow(THIRD, '0.1', BASE_TO));
  const adapters = fakeAdapters({ base: { status: 'unknown' } });

  await assert.rejects(
    autoSend({
      cluster: 'testnet', home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '0.2',
      adapters, now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof OpenRows, String(error));
      assert.equal(exitCodeFor(error), 7);
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0, 'the bound is read before any signature');
  assert.equal(readRows(home).filter((row) => isTerms(row)).length, 3, 'and appends nothing');
});

test('revoke closes an open x402 row', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  const adapters = fakeAdapters();

  const view = await revoke({
    home, address: SELLER, network: 'base', adapters, now: NOW, cluster: 'testnet',
  });

  const rows = readRows(home);
  assert.equal(rows.length, 2, 'one resolution appended, the terms row untouched');
  const resolution = /** @type {import('../../src/ledger/schema.mjs').RevokedRow} */ (rows[1]);
  assert.equal(resolution.type, 'revoked');
  assert.equal(resolution.ref, ID, 'the revoke names the payment it closes');
  assert.equal(resolution.reason, 'manual', 'a human asked for this, in words');
  assert.equal(view.revoked, 1);
  assert.deepEqual(view.refs, [ID]);
  assert.deepEqual(view.types, ['x402'], 'the view says what kind of payment it closed');
  assert.deepEqual(view.hashes, [null], 'there is no hash to hold on to: the seller broadcasts');
  assert.equal(adapters.base.calls.statusOf, 0, 'a revoke never asks a chain, x402 or not');

  const state = fold(rows, NOW, 'testnet');
  assert.equal(state.stateOf.get(ID), 'revoked');
  assert.equal(state.openRows.length, 0);
  assert.deepEqual(state.byAsset.base.USDC, { settled: 0n, open: 0n },
    'the reservation is released, exactly as a revoked send releases its reservation');
  assert.equal(knownPayees(rows, 'testnet', 'base').has(SELLER), false,
    'design: x402 §12 — known after an x402 row, unknown again after a revoke');
});

test('revoke leaves a settled x402 row as history: the money went', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  appendRow(home, settledRow({ id: RES, ts: NOW.toISOString(), ref: ID, hash: '0xsettled-1' }));
  const adapters = fakeAdapters();

  await assert.rejects(
    revoke({ home, address: SELLER, network: 'base', adapters, now: NOW, cluster: 'testnet' }),
    (error) => {
      assert.ok(error instanceof UsageError, String(error));
      assert.equal(exitCodeFor(error), 2);
      assert.match(error.message, /no open payment/);
      return true;
    },
  );
  assert.equal(readRows(home).length, 2, 'nothing is appended for a payment that completed');
  const state = fold(readRows(home), NOW, 'testnet');
  assert.equal(state.stateOf.get(ID), 'settled');
  assert.equal(state.byAsset.base.USDC.settled, USDC, 'today still counts what today spent');
  assert.equal(knownPayees(readRows(home), 'testnet', 'base').has(SELLER), true,
    'settling is what buys trust, and a revoke cannot sell it back');
});

test('a revoked x402 row still counts as a payment the wallet made', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  appendRow(home, terms());
  appendRow(home, settledRow({ id: RES, ts: NOW.toISOString(), ref: ID, hash: '0xsettled-1' }));
  appendRow(home, revokedRow({ id: THIRD, ts: NOW.toISOString(), ref: ID, reason: 'manual' }));

  // Two resolutions for one row: the last one wins in `fold`, and a revoke that arrives
  // after a settlement must not rewrite history into "nothing was spent".
  const state = fold(readRows(home), NOW, 'testnet');
  assert.equal(state.stateOf.get(ID), 'revoked');
  assert.deepEqual(state.byAsset.base.USDC, { settled: 0n, open: 0n });
  assert.equal(knownPayees(readRows(home), 'testnet', 'base').has(SELLER), false);
});
