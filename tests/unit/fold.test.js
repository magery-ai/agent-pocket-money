import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, knownPayees, spentToday } from '../../src/ledger/fold.mjs';
import { signedRow, x402Row } from '../../src/ledger/schema.mjs';
import { InternalError } from '../../src/shared/errors.mjs';

/**
 * @param {string} id
 * @param {string} day
 * @param {string} amount
 * @returns {import('../../src/ledger/schema.mjs').SignedRow}
 */
const signed = (id, day, amount) => ({ v: 1, id, type: 'signed', ts: `${day}T23:59:00.000Z`, day, cluster: 'testnet', network: 'solana', asset: 'USDC', amount, to: 'x', fee: '0', feeAsset: 'SOL', hash: 'h' + id, raw: 'r' });

/**
 * @param {string} id
 * @param {string} day
 * @param {string} amount
 * @param {Partial<import('../../src/ledger/schema.mjs').SignedRow>} [overrides]
 * @returns {import('../../src/ledger/schema.mjs').SignedRow}
 */
const signedWith = (id, day, amount, overrides = {}) => ({ ...signed(id, day, amount), ...overrides });

/**
 * An `x402` terms row: an authorization this wallet signed for a seller to broadcast. No transaction
 * of ours, so no chain to ask about it — which is what these tests are about. Ids are ULIDs because
 * `x402Row` runs the same validator the ledger does.
 *
 * @param {string} letter
 * @param {string} day
 * @param {string} amount
 * @param {Partial<import('../../src/ledger/schema.mjs').X402Fields>} [overrides]
 * @returns {import('../../src/ledger/schema.mjs').X402Row}
 */
const x402 = (letter, day, amount, overrides = {}) => x402Row({
  id: `01${'A'.repeat(23)}${letter}`,
  ts: `${day}T23:59:00.000Z`,
  day,
  cluster: 'testnet',
  network: 'base',
  asset: 'USDC',
  amount,
  to: `0x${'ab'.repeat(20)}`,
  fee: '0',
  feeAsset: 'ETH',
  host: 'api.example.com',
  url: 'https://api.example.com/premium',
  validBefore: `${day}T23:59:30.000Z`,
  ...overrides,
});

/**
 * @param {string} id
 * @param {'settled' | 'failed' | 'expired' | 'revoked'} type
 * @param {string} ref
 * @param {string} [reason]
 * @returns {import('../../src/ledger/schema.mjs').ResolutionRow}
 */
function resolution(id, type, ref, reason = 'blockhash expired') {
  const ts = '2026-12-12T00:01:00.000Z';
  if (type === 'settled') return { v: 1, id, type: 'settled', ts, ref, hash: 'h' };
  if (type === 'failed') return { v: 1, id, type: 'failed', ts, ref, error: 'x' };
  if (type === 'revoked') return { v: 1, id, type: 'revoked', ts, ref, reason: 'payee revoked' };
  return { v: 1, id, type: 'expired', ts, ref, reason };
}

/** @param {string} day @returns {Date} */
const at = (day) => new Date(`${day}T12:00:00.000Z`);

test('settled keeps its amount on the signed day; failed releases', () => {
  /** @type {import('../../src/ledger/schema.mjs').Row[]} */
  const rows = [
    signed('a', '2026-12-11', '1.25'),
    { v: 1, id: 's1', type: 'settled', ts: '2026-12-12T00:01:00.000Z', ref: 'a', hash: 'h' },
    signed('b', '2026-12-11', '2.00'),
    { v: 1, id: 'f1', type: 'failed', ts: '2026-12-11T23:59:59.000Z', ref: 'b', error: 'x' },
  ];
  const sameDay = fold(rows, new Date('2026-12-11T12:00:00.000Z'), 'testnet');
  assert.equal(sameDay.byAsset.solana.USDC.settled, 1_250_000n); // row a on its signed day
  assert.equal(sameDay.byAsset.solana.USDC.open, 0n);
  assert.equal(sameDay.stateOf.get('a'), 'settled');
  assert.equal(sameDay.stateOf.get('b'), 'failed');
  const nextDay = fold(rows, new Date('2026-12-12T12:00:00.000Z'), 'testnet');
  assert.equal(nextDay.byAsset.solana.USDC.settled, 0n); // settlement did not move the day
});

test('an unresolved signed row reserves its amount as open', () => {
  const rows = [signed('a', '2026-12-11', '0.50')];
  const result = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(result.stateOf.get('a'), 'open');
  assert.equal(result.byAsset.solana.USDC.open, 500_000n);
  assert.equal(result.byAsset.solana.USDC.settled, 0n);
  assert.deepEqual(result.openRows, rows);
});

test('a settled row is counted once, never summed with its signed row', () => {
  const rows = [
    signed('a', '2026-12-11', '1.00'),
    resolution('s1', 'settled', 'a'),
    signed('b', '2026-12-11', '2.00'),
  ];
  const result = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(result.byAsset.solana.USDC.settled, 1_000_000n);
  assert.equal(result.byAsset.solana.USDC.open, 2_000_000n);
  assert.equal(result.openRows.length, 1);
});

test('expired releases the reservation on the signed day', () => {
  const rows = [
    signed('a', '2026-12-11', '1.25'),
    resolution('e1', 'expired', 'a'),
  ];
  const result = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(result.stateOf.get('a'), 'expired');
  assert.equal(result.byAsset.solana.USDC.settled, 0n);
  assert.equal(result.byAsset.solana.USDC.open, 0n);
  assert.deepEqual(result.openRows, []);
});

/**
 * The asymmetry is the point: a signed row this wallet broadcast can be looked up, so its expiry is a
 * fact and its money comes back. An x402 authorization cannot be asked about at all, so an expired one
 * is only this client's clock, and the cost of guessing wrong is spending past maxPerDay.
 */
test('an expired x402 row leaves the open set but stays counted for its day', () => {
  const row = x402('A', '2026-12-11', '1.25');
  const rows = [row, resolution('E1', 'expired', row.id, 'x402-window-passed')];
  const sameDay = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(sameDay.stateOf.get(row.id), 'expired');
  assert.deepEqual(sameDay.openRows, [], 'it is no longer an open row');
  assert.deepEqual(sameDay.byAsset.base.USDC, { settled: 0n, open: 1_250_000n });
  assert.equal(spentToday(sameDay.byAsset, 'base', 'USDC'), 1_250_000n,
    'the seller may have redeemed it, and there is no chain for this client to ask');

  const nextDay = fold(rows, at('2026-12-12'), 'testnet');
  assert.equal(spentToday(nextDay.byAsset, 'base', 'USDC'), 0n, 'the utc day ends and the budget returns');
});

test('a failed or revoked x402 row releases its amount', () => {
  const refused = x402('A', '2026-12-11', '1.00');
  const failed = fold([refused, resolution('F1', 'failed', refused.id)], at('2026-12-11'), 'testnet');
  assert.equal(spentToday(failed.byAsset, 'base', 'USDC'), 0n, 'the seller said no');

  const closed = x402('B', '2026-12-11', '1.00');
  const revoked = fold([closed, resolution('R1', 'revoked', closed.id)], at('2026-12-11'), 'testnet');
  assert.equal(spentToday(revoked.byAsset, 'base', 'USDC'), 0n, 'a human closed the row');
});

test('the last resolution for a signed row wins deterministically', () => {
  const rows = [
    signed('a', '2026-12-11', '1.00'),
    resolution('s1', 'settled', 'a'),
    resolution('f1', 'failed', 'a'),
  ];
  const failedLast = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(failedLast.stateOf.get('a'), 'failed');
  assert.equal(failedLast.byAsset.solana.USDC.settled, 0n);

  const settledLast = fold([rows[0], rows[2], rows[1]], at('2026-12-11'), 'testnet');
  assert.equal(settledLast.stateOf.get('a'), 'settled');
  assert.equal(settledLast.byAsset.solana.USDC.settled, 1_000_000n);
});

test('byAsset is initialized for every network and asset', () => {
  const { byAsset } = fold([], at('2026-12-11'), 'testnet');
  assert.deepEqual(byAsset, {
    solana: { SOL: { settled: 0n, open: 0n }, USDC: { settled: 0n, open: 0n } },
    base: { ETH: { settled: 0n, open: 0n }, USDC: { settled: 0n, open: 0n } },
  });
});

test('byAsset filters by network, asset, and the signed day', () => {
  const rows = [
    signedWith('a', '2026-12-11', '1.00'),
    signedWith('b', '2026-12-11', '2', { network: 'base', asset: 'ETH', feeAsset: 'ETH' }),
    signedWith('c', '2026-12-11', '3.5', { network: 'base', asset: 'USDC', feeAsset: 'ETH' }),
    signedWith('d', '2026-12-10', '9'),
  ];
  const result = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(result.byAsset.solana.USDC.open, 1_000_000n);
  assert.equal(result.byAsset.solana.SOL.open, 0n);
  assert.equal(result.byAsset.base.ETH.open, 2n * 10n ** 18n);
  assert.equal(result.byAsset.base.USDC.open, 3_500_000n);
  assert.equal(result.openRows.length, 4); // stateOf and openRows stay global
  assert.equal(result.openRows.filter((row) => row.network === 'solana').length, 2);
  assert.equal(result.openRows.filter((row) => row.network === 'base').length, 2);
});

test('a resolution without a signed row is ignored', () => {
  const result = fold([resolution('s1', 'settled', 'ghost')], at('2026-12-11'), 'testnet');
  assert.equal(result.stateOf.size, 0);
  assert.equal(result.byAsset.solana.USDC.settled, 0n);
});

test('spentToday adds settled and open and tolerates a missing key', () => {
  const rows = [
    signed('a', '2026-12-11', '1.00'),
    resolution('s1', 'settled', 'a'),
    signed('b', '2026-12-11', '2.00'),
  ];
  const { byAsset } = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(spentToday(byAsset, 'solana', 'USDC'), 3_000_000n);
  assert.equal(spentToday(byAsset, 'solana', 'SOL'), 0n);
  assert.equal(spentToday(byAsset, 'unknown', 'NOPE'), 0n);
});

test('counts only the active cluster for the daily total but keeps every open row global', () => {
  const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
  const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
  const fields = /** @type {import('../../src/ledger/schema.mjs').SignedFields} */ ({
    id: ID_A, ts: '2026-12-11T08:00:00.000Z', cluster: 'testnet', network: 'solana',
    asset: 'USDC', amount: '1', to: 'x', fee: '0.000005', feeAsset: 'SOL',
    hash: 'h', raw: 'r',
  });
  const rows = [
    signedRow({ ...fields, id: ID_A, cluster: 'testnet', amount: '1' }),
    signedRow({ ...fields, id: ID_B, cluster: 'mainnet', amount: '2' }),
  ];
  const testnet = fold(rows, at('2026-12-11'), 'testnet');
  const mainnet = fold(rows, at('2026-12-11'), 'mainnet');
  assert.equal(testnet.byAsset.solana.USDC.open, 1_000_000n);
  assert.equal(mainnet.byAsset.solana.USDC.open, 2_000_000n);
  assert.deepEqual(testnet.openRows.map((r) => r.id), [ID_A, ID_B]);
  assert.equal(mainnet.openRows.length, 2);
});

test('fold requires a known cluster', () => {
  assert.throws(
    () => fold([], at('2026-12-11'), /** @type {any} */ (undefined)),
    InternalError,
  );
  assert.throws(
    () => fold([], at('2026-12-11'), /** @type {any} */ ('devnet')),
    InternalError,
  );
});

test('knownPayees counts a settled row and a still-open one, in any order', () => {
  const paid = signedWith('a', '2026-12-09', '1', { to: 'one' });
  const open = signedWith('b', '2026-12-09', '1', { to: 'two' });

  assert.deepEqual(
    [...knownPayees([resolution('r1', 'settled', paid.id), paid, open], 'testnet', 'solana')],
    ['one', 'two'],
  );
});

test('knownPayees excludes failed and expired rows', () => {
  const failed = signedWith('a', '2026-12-09', '1', { to: 'gone' });
  const expired = signedWith('b', '2026-12-09', '1', { to: 'lost' });
  const rows = [
    failed, resolution('r1', 'failed', failed.id),
    expired, resolution('r2', 'expired', expired.id),
  ];

  assert.deepEqual([...knownPayees(rows, 'testnet', 'solana')], []);
});

test('knownPayees is scoped to one cluster and one network', () => {
  const mine = signedWith('a', '2026-12-09', '1', { to: 'mine' });
  const onBase = signedWith('b', '2026-12-09', '1', { to: 'shared', network: 'base' });
  const onMainnet = signedWith('c', '2026-12-09', '1', { to: 'theirs', cluster: 'mainnet' });
  const rows = [
    mine, resolution('r1', 'settled', mine.id),
    onBase, resolution('r2', 'settled', onBase.id),
    onMainnet, resolution('r3', 'settled', onMainnet.id),
  ];

  assert.deepEqual([...knownPayees(rows, 'testnet', 'solana')], ['mine']);
  assert.deepEqual([...knownPayees(rows, 'testnet', 'base')], ['shared']);
  assert.deepEqual([...knownPayees(rows, 'mainnet', 'solana')], ['theirs']);
});

test('knownPayees needs the signed row, not only a settled reference', () => {
  assert.deepEqual([...knownPayees([resolution('r', 'settled', 'a')], 'testnet', 'solana')], []);
});

test('knownPayees ignores the day and the asset and lists a payee once', () => {
  const usdc = signedWith('a', '2026-12-09', '1', { to: 'payee' });
  const sol = signedWith('b', '2026-12-12', '1', { to: 'payee', asset: 'SOL' });
  const unpaid = signedWith('c', '2026-12-12', '1', { to: 'other' });

  assert.deepEqual([...knownPayees([usdc, sol, unpaid], 'testnet', 'solana')], ['payee', 'other']);
});

test('a revoked row releases like an expired one and de-trusts the payee', () => {
  const rows = [signed('a', '2026-12-11', '1.00'), resolution('r1', 'revoked', 'a')];
  const result = fold(rows, at('2026-12-11'), 'testnet');
  assert.equal(result.stateOf.get('a'), 'revoked');
  assert.equal(result.byAsset.solana.USDC.open, 0n);
  assert.equal(result.byAsset.solana.USDC.settled, 0n);
  assert.deepEqual(result.openRows, []);
  assert.deepEqual([...knownPayees(rows, 'testnet', 'solana')], []);
});

test('an open payee stays known until a revoked row drops it', () => {
  const open = [signedWith('a', '2026-12-11', '1.00', { to: 'payee' })];
  assert.deepEqual([...knownPayees(open, 'testnet', 'solana')], ['payee']);
  const revoked = [...open, resolution('r1', 'revoked', 'a')];
  assert.deepEqual([...knownPayees(revoked, 'testnet', 'solana')], []);
});
