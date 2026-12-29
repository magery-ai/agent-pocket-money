import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendRow } from '../../src/ledger/append.mjs';
import { settledRow, signedRow } from '../../src/ledger/schema.mjs';
import { newUlid } from '../../src/shared/id.mjs';
import { ChainError } from '../../src/shared/errors.mjs';
import {
  ledgerPath,
  lockPath,
  pendingDir,
  policyPath,
} from '../../src/shared/paths.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import {
  AUTO_POLICY,
  DAY,
  NOW,
  OPEN_POLICY,
  SOL_TO,
  fakeAdapters,
  seedKeys,
  writePolicy,
} from '../helpers/adversarial.mjs';

const SEND = ['send', '--dry-run', '--network', 'solana', '--asset', 'USDC', '--to', SOL_TO, '--amount', '1.25'];
const OTHER_SOL_TO = '9otherPayeeAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const CLOSED_POLICY = {
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0', maxPerDay: '0' },
    USDC: { maxPerSend: '0', maxPerDay: '0' },
  },
  base: {
    ETH: { maxPerSend: '0', maxPerDay: '0' },
    USDC: { maxPerSend: '0', maxPerDay: '0' },
  },
};

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-dry-run-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writeClosed(home, policy) {
  writePolicy(home, policy);
}

/**
 * One settled send to `to`, so `allowlist` knows the payee.
 *
 * @param {string} home
 * @param {string} to
 * @returns {void}
 */
function payee(home, to) {
  const row = signedRow({
    id: newUlid(new Date(`${DAY}T11:00:00.000Z`)),
    ts: `${DAY}T11:00:00.000Z`,
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1',
    to,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: `dry-${to}`,
    raw: 'bytes',
  });
  appendRow(home, row);
  appendRow(home, settledRow({
    id: newUlid(new Date(`${DAY}T11:00:01.000Z`)),
    ts: `${DAY}T11:00:01.000Z`,
    ref: row.id,
    hash: row.hash,
  }));
}

/** @param {string} home */
function assertNoStateWrites(home) {
  assert.equal(existsSync(ledgerPath(home)), false, 'dry-run must not create the ledger');
  assert.equal(existsSync(pendingDir(home)), false, 'dry-run must not create pending/');
  assert.equal(existsSync(lockPath(home)), false, 'dry-run must not take the lock');
}

test('a dry-run quote prints the terms and a real fee without signing', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const { code, out, err } = await runDispatch(SEND, home, adapters);

  assert.equal(code, 0);
  assert.equal(err, '');
  assert.equal(out, [
    'cluster: testnet',
    'network: solana (devnet)',
    'asset:   USDC',
    `to:      ${SOL_TO}`,
    'amount:  1.25',
    'fee est: 0.000005 SOL (not counted against the limit)',
    'approval: would ask for approval (every payment)',
    'would send: yes',
    '',
  ].join('\n'));
  assert.equal(adapters.solana.calls.estimateFee, 1);
  assert.equal(adapters.solana.calls.balanceOf, 2);
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.solana.calls.broadcast, 0);
  assertNoStateWrites(home);
});

test('a dry-run quote with --json prints the documented object', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const { code, out } = await runDispatch([...SEND, '--json'], home, adapters);

  assert.equal(code, 0);
  assert.equal(out, `${JSON.stringify({
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    to: SOL_TO,
    amount: '1.25',
    fee: '0.000005',
    feeAsset: 'SOL',
    approval: 'every-payment',
    guards: { ok: true },
  })}\n`);
  assertNoStateWrites(home);
});

test('a dry-run quote for a known allowlist payee says no code is asked', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, { ...OPEN_POLICY, mode: 'allowlist' });
  payee(home, SOL_TO);
  const before = ledgerText(home);
  const adapters = fakeAdapters();

  const { code, out } = await runDispatch(SEND, home, adapters);
  const json = await runDispatch([...SEND, '--json'], home, adapters);

  assert.equal(code, 0, out);
  assert.match(out, /approval: would sign inside the caps/);
  assert.equal(JSON.parse(json.out).approval, 'none');
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.solana.calls.broadcast, 0);
  assertQuoteWritesNothing(home, before);
});

test('a dry-run quote for a new allowlist payee says a code is asked', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, { ...OPEN_POLICY, mode: 'allowlist' });
  payee(home, SOL_TO);
  const before = ledgerText(home);
  const adapters = fakeAdapters();

  const { code, out } = await runDispatch([
    'send', '--dry-run', '--network', 'solana', '--asset', 'USDC', '--to', OTHER_SOL_TO,
    '--amount', '1.25',
  ], home, adapters);
  const json = await runDispatch([
    'send', '--dry-run', '--network', 'solana', '--asset', 'USDC', '--to', OTHER_SOL_TO,
    '--amount', '1.25', '--json',
  ], home, adapters);

  assert.equal(code, 0, out);
  assert.match(out, /approval: would ask for approval \(new payee\)/);
  assert.equal(JSON.parse(json.out).approval, 'new-payee');
  assertQuoteWritesNothing(home, before);
});

/**
 * The quote path may read the ledger it is asked about, but it must not change it.
 *
 * @param {string} home
 * @param {string} before
 * @returns {void}
 */
function assertQuoteWritesNothing(home, before) {
  assert.equal(ledgerText(home), before, 'dry-run must not append a ledger row');
  assert.equal(existsSync(pendingDir(home)), false, 'dry-run must not create pending/');
  assert.equal(existsSync(lockPath(home)), false, 'dry-run must not take the lock');
}

/** @param {string} home @returns {string} */
function ledgerText(home) {
  return existsSync(ledgerPath(home)) ? readFileSync(ledgerPath(home), 'utf8') : '';
}

test('a dry-run quote in auto mode says no code is asked', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, AUTO_POLICY);
  const adapters = fakeAdapters();

  const { code, out, err } = await runDispatch([...SEND, '--json'], home, adapters);

  assert.equal(code, 0, err);
  assert.equal(JSON.parse(out).approval, 'none');
  assertNoStateWrites(home);
});

test('a per-send denial exits 3 before any chain read', async () => {
  const home = tempHome();
  seedKeys(home);
  writeClosed(home, CLOSED_POLICY);
  const adapters = fakeAdapters();

  const { code, out, err } = await runDispatch(SEND, home, adapters);

  assert.equal(code, 3);
  assert.equal(out, '');
  assert.match(err, /denied: amount exceeds the per-send limit/);
  assert.match(err, /key: solana\.USDC\.maxPerSend/);
  assert.equal(adapters.solana.calls.estimateFee, 0);
  assert.equal(adapters.solana.calls.balanceOf, 0);
  assertNoStateWrites(home);
});

test('a daily denial exits 4 before any chain read', async () => {
  const home = tempHome();
  seedKeys(home);
  writeClosed(home, {
    ...OPEN_POLICY,
    solana: {
      ...OPEN_POLICY.solana,
      USDC: { maxPerSend: '10', maxPerDay: '2' },
    },
  });
  const adapters = fakeAdapters();

  const { code, out, err } = await runDispatch([
    'send', '--dry-run', '--network', 'solana', '--asset', 'USDC', '--to', SOL_TO, '--amount', '3',
  ], home, adapters);
  assert.equal(code, 4);
  assert.equal(out, '');
  assert.match(err, /denied: amount exceeds the daily limit/);
  assert.match(err, /key: solana\.USDC\.maxPerDay/);
  assert.equal(adapters.solana.calls.estimateFee, 0);
  assert.equal(adapters.solana.calls.balanceOf, 0);
  assertNoStateWrites(home);
});

test('an insufficient token balance exits 6 with the real send message', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters({ solana: { balances: { SOL: '1', USDC: '0.5' } } });

  const { code, out, err } = await runDispatch(SEND, home, adapters);

  assert.equal(code, 6);
  assert.equal(out, '');
  assert.match(err, /insufficient: USDC balance does not cover amount/);
  assert.match(err, /shortfall/);
  assert.match(err, /top up/);
  assert.equal(adapters.solana.calls.estimateFee, 1);
  assert.equal(adapters.solana.calls.balanceOf, 2);
  assertNoStateWrites(home);
});

test('a denied quote with --json prints the generic error envelope', async () => {
  const home = tempHome();
  seedKeys(home);
  writeClosed(home, CLOSED_POLICY);
  const adapters = fakeAdapters();

  const { code, out, err } = await runDispatch([...SEND, '--json'], home, adapters);

  assert.equal(code, 3);
  const envelope = JSON.parse(out);
  assert.equal(envelope.error.code, 3);
  assert.equal(envelope.error.reason, 'per-send-limit');
  assert.match(envelope.error.message, /per-send limit/);
  assert.match(err, /denied: amount exceeds the per-send limit/);
  assertNoStateWrites(home);
});

test('send --request refuses --dry-run with a usage error', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters();

  const { code, out, err } = await runDispatch([
    'send', '--request', '01ARZ3NDEKTSV4RRFFQ69G5FAV', '--dry-run',
  ], home, adapters);

  assert.equal(code, 2);
  assert.equal(out, '');
  assert.match(err, /usage: send --request does not accept --dry-run/);
  assertNoStateWrites(home);
});

test('a fee-estimate failure exits 8 and writes nothing', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const adapters = fakeAdapters({
    solana: {
      estimateFee: async () => {
        throw new ChainError('chain-error', 'chain-error: estimateFee failed');
      },
    },
  });

  const { code, out, err } = await runDispatch(SEND, home, adapters);

  assert.equal(code, 8);
  assert.equal(out, '');
  assert.match(err, /chain-error/);
  assert.equal(adapters.solana.calls.buildAndSign, 0);
  assert.equal(adapters.solana.calls.broadcast, 0);
  assertNoStateWrites(home);
});
