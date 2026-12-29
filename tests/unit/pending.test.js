import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { ApprovalUnusable, UsageError } from '../../src/shared/errors.mjs';
import { intentHash } from '../../src/shared/json.mjs';
import { pendingDir, pendingPath } from '../../src/shared/paths.mjs';
import {
  approvePending,
  cancelPending,
  countOpen,
  createPending,
  deletePending,
  findPendingByIntentHash,
  isExpired,
  listPending,
  openPending,
  readPending,
} from '../../src/ledger/pending.mjs';

const NOW = new Date('2026-12-11T12:00:00.000Z');
const TTL = 15 * 60 * 1000;
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const ID_C = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
/** @typedef {import('../../src/net/cluster.mjs').Cluster} Cluster */
/** @type {{ cluster: Cluster, network: 'solana', asset: 'USDC', to: string, amount: string }} */
const INTENT_A = { cluster: 'testnet', network: 'solana', asset: 'USDC', to: 'destination', amount: '1.25' };
/** @type {{ cluster: Cluster, network: 'base', asset: 'ETH', to: string, amount: string }} */
const INTENT_B = { cluster: 'testnet', network: 'base', asset: 'ETH', to: '0xabc', amount: '0.5' };

/** A fresh, isolated home per test; the real home is never used. */
function tempHome() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-pending-'));
}

/**
 * @param {string} home
 * @param {string} id
 * @param {{ cluster: Cluster, network: 'solana' | 'base', asset: 'SOL' | 'ETH' | 'USDC', to: string, amount: string }} intent
 * @param {Date} now
 * @param {{ feeEstimate?: string, feeAsset?: 'SOL' | 'ETH' | 'USDC', policyMode?: 'auto' | 'confirm' }} [extra]
 */
function make(home, id, intent, now, extra = {}) {
  return createPending(home, {
    id,
    now,
    intent,
    feeEstimate: '0.000005',
    feeAsset: intent.network === 'base' ? 'ETH' : 'SOL',
    policyMode: 'confirm',
    ...extra,
  });
}

test('createPending writes a 0600 file with exact terms and a 15-minute TTL', () => {
  const home = tempHome();
  const row = make(home, ID_A, INTENT_A, NOW);

  assert.equal(row.createdAt, '2026-12-11T12:00:00.000Z');
  assert.equal(row.expiresAt, '2026-12-11T12:15:00.000Z');
  assert.equal(Date.parse(row.expiresAt) - Date.parse(row.createdAt), TTL);
  assert.equal(row.intentHash, intentHash(INTENT_A));
  assert.equal(row.cluster, 'testnet');
  assert.match(row.code, /^[0-9A-HJKMNP-TV-Z]{6}$/);
  assert.equal(row.code, row.code.toUpperCase());
  assert.equal('approvedAt' in row, false);

  const path = pendingPath(home, ID_A);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(statSync(pendingDir(home)).mode & 0o777, 0o700);

  const body = readFileSync(path, 'utf8');
  assert.equal(body, `${JSON.stringify(row)}\n`);
  assert.deepEqual(Object.keys(JSON.parse(body)).sort(), [
    'amount', 'asset', 'cluster', 'code', 'createdAt', 'expiresAt', 'feeAsset', 'feeEstimate',
    'id', 'intentHash', 'network', 'policyMode', 'to', 'v',
  ]);
  assert.equal(/privateKey|secret|mnemonic|signature|"raw"/.test(body), false);
});

test('records the cluster and reads a legacy file as testnet without rewriting it', () => {
  const home = tempHome();
  const row = make(home, ID_A, { ...INTENT_A, cluster: 'mainnet' }, NOW);
  assert.equal(readPending(home, ID_A).cluster, 'mainnet');

  const legacy = /** @type {Record<string, unknown>} */ ({ ...row });
  delete legacy.cluster;
  const path = pendingPath(home, ID_A);
  writeFileSync(path, `${JSON.stringify(legacy)}\n`);
  assert.equal(readPending(home, ID_A).cluster, 'testnet');
  assert.equal(readFileSync(path, 'utf8'), `${JSON.stringify(legacy)}\n`);
});

test('createPending requires an explicit cluster and writes nothing without it', () => {
  const home = tempHome();
  const intent = /** @type {any} */ ({
    network: 'solana', asset: 'USDC', to: 'destination', amount: '1.25',
  });
  assert.throws(
    () => make(home, ID_A, intent, NOW),
    UsageError,
  );
  assert.equal(existsSync(pendingDir(home)), false);
});

test('rejects a pending file whose cluster is not a cluster value', () => {
  const home = tempHome();
  const row = make(home, ID_A, INTENT_A, NOW);
  writeFileSync(pendingPath(home, ID_A), JSON.stringify({ ...row, cluster: 'devnet' }));
  assert.throws(() => readPending(home, ID_A), (error) => {
    assert.ok(error instanceof ApprovalUnusable);
    assert.equal(error.code, undefined);
    assert.equal(exitCodeFor(error), 12);
    assert.equal(error.detail.cause, 'cluster');
    return true;
  });
});

test('approvePending records approvedAt and leaves the request live', () => {
  const home = tempHome();
  make(home, ID_A, INTENT_A, NOW);
  assert.equal(readPending(home, ID_A).approvedAt, undefined);

  const approved = approvePending(home, ID_A, new Date(NOW.getTime() + 60_000));
  assert.equal(approved.approvedAt, '2026-12-11T12:01:00.000Z');
  assert.deepEqual(readPending(home, ID_A), approved);
  assert.equal(countOpen(home, NOW), 1);
});

test('listPending reads live files sorted by id', () => {
  const home = tempHome();
  make(home, ID_B, INTENT_B, NOW);
  make(home, ID_A, INTENT_A, NOW);

  assert.deepEqual(listPending(home).map((row) => row.id), [ID_A, ID_B]);
  assert.equal(readPending(home, ID_A).to, INTENT_A.to);
});

test('malformed files are exit 12 on read and skipped by listPending', () => {
  const home = tempHome();
  make(home, ID_A, INTENT_A, NOW);
  mkdirSync(pendingDir(home), { recursive: true });
  writeFileSync(pendingPath(home, ID_B), '{');
  writeFileSync(pendingPath(home, ID_C), JSON.stringify({ v: 1, id: ID_C }));

  for (const id of [ID_B, ID_C]) {
    assert.throws(() => readPending(home, id), (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(error.reason, 'approval-unusable');
      assert.equal(exitCodeFor(error), 12);
      return true;
    });
  }

  assert.deepEqual(listPending(home).map((row) => row.id), [ID_A]);
  assert.equal(countOpen(home, NOW), 1);
});

test('a pending file with a missing or malformed code is ApprovalUnusable', () => {
  const home = tempHome();
  const row = make(home, ID_A, INTENT_A, NOW);
  const path = pendingPath(home, ID_A);

  for (const code of [undefined, '', 'TOO7LONG', 'abc123', 'ABCDEI']) {
    const value = /** @type {Record<string, unknown>} */ ({ ...row });
    if (code === undefined) delete value.code;
    else value.code = code;
    writeFileSync(path, `${JSON.stringify(value)}\n`);
    assert.throws(() => readPending(home, ID_A), (error) => exitCodeFor(error) === 12);
  }

  writeFileSync(path, `${JSON.stringify(row)}\n`);
  assert.equal(readPending(home, ID_A).code, row.code);
});

test('unknown and non-ULID ids are ApprovalUnusable, never a path escape', () => {
  const home = tempHome();
  assert.throws(() => readPending(home, ID_A), (error) => exitCodeFor(error) === 12);
  assert.throws(() => readPending(home, '../escape'), (error) => {
    assert.ok(error instanceof ApprovalUnusable);
    return exitCodeFor(error) === 12;
  });
});

test('createPending rejects a non-ULID id before touching the path', () => {
  const home = tempHome();
  assert.throws(() => make(home, 'short', INTENT_A, NOW), UsageError);
  assert.equal(existsSync(pendingDir(home)), false);
});

test('findPendingByIntentHash returns the first unexpired row, approved or not', () => {
  const home = tempHome();
  const now = NOW;
  make(home, ID_A, INTENT_A, new Date(now.getTime() - TTL - 1000));
  const live = make(home, ID_B, INTENT_A, now);

  assert.equal(findPendingByIntentHash(home, live.intentHash, 'testnet', now)?.id, ID_B);
  approvePending(home, ID_B, now);
  assert.equal(findPendingByIntentHash(home, live.intentHash, 'testnet', now)?.approvedAt !== undefined, true);
  assert.equal(findPendingByIntentHash(home, '0'.repeat(64), 'testnet', now), null);
});

test('findPendingByIntentHash filters by cluster without changing the hash', () => {
  const home = tempHome();
  const mainnet = make(home, ID_A, { ...INTENT_A, cluster: 'mainnet' }, NOW);
  const testnet = make(home, ID_B, INTENT_A, NOW);

  assert.equal(mainnet.intentHash, testnet.intentHash);
  assert.equal(findPendingByIntentHash(home, testnet.intentHash, 'testnet', NOW)?.id, ID_B);
  assert.equal(findPendingByIntentHash(home, mainnet.intentHash, 'mainnet', NOW)?.id, ID_A);
});

test('findPendingByIntentHash uses the injected now for expiry', () => {
  const home = tempHome();
  const expired = make(home, ID_A, INTENT_A, NOW);
  const live = make(home, ID_B, INTENT_B, new Date(NOW.getTime() + 2 * 60_000));
  const now = new Date(NOW.getTime() + TTL + 60_000);

  assert.equal(findPendingByIntentHash(home, expired.intentHash, 'testnet', now), null);
  assert.equal(findPendingByIntentHash(home, live.intentHash, 'testnet', now)?.id, ID_B);
});

test('countOpen ignores expired requests', () => {
  const home = tempHome();
  make(home, ID_A, INTENT_A, NOW);
  make(home, ID_B, INTENT_B, new Date(NOW.getTime() - TTL - 1));

  assert.equal(countOpen(home, NOW), 1);
});

test('isExpired treats the expiry instant as expired', () => {
  const home = tempHome();
  const row = make(home, ID_A, INTENT_A, NOW);
  const expires = Date.parse(row.expiresAt);

  assert.equal(isExpired(row, new Date(expires - 1)), false);
  assert.equal(isExpired(row, new Date(expires)), true);
  assert.equal(isExpired(row, new Date(NOW.getTime() + TTL + 1)), true);
});

test('openPending returns a live row and refuses an expired one', () => {
  const home = tempHome();
  make(home, ID_A, INTENT_A, NOW);

  assert.equal(openPending(home, ID_A, NOW).id, ID_A);
  assert.throws(
    () => openPending(home, ID_A, new Date(NOW.getTime() + TTL)),
    ApprovalUnusable,
  );
  assert.equal(readPending(home, ID_A).id, ID_A);
});

test('approvePending refuses expired and unknown requests', () => {
  const home = tempHome();
  make(home, ID_A, INTENT_A, NOW);

  assert.throws(
    () => approvePending(home, ID_A, new Date(NOW.getTime() + TTL)),
    ApprovalUnusable,
  );
  assert.throws(() => approvePending(home, ID_B, NOW), ApprovalUnusable);
  assert.equal('approvedAt' in readPending(home, ID_A), false);
});

test('cancelPending returns the terms before unlinking the file', () => {
  const home = tempHome();
  const created = make(home, ID_A, INTENT_A, NOW);
  const cancelled = cancelPending(home, ID_A, new Date(NOW.getTime() + 60_000));

  assert.deepEqual(cancelled, created);
  assert.equal(existsSync(pendingPath(home, ID_A)), false);
  assert.throws(() => readPending(home, ID_A), ApprovalUnusable);
  assert.throws(() => cancelPending(home, ID_A, NOW), ApprovalUnusable);
});

test('cancelPending refuses an expired request and leaves it on disk', () => {
  const home = tempHome();
  make(home, ID_A, INTENT_A, NOW);

  assert.throws(
    () => cancelPending(home, ID_A, new Date(NOW.getTime() + TTL)),
    ApprovalUnusable,
  );
  assert.equal(existsSync(pendingPath(home, ID_A)), true);
});

test('deletePending is idempotent and ignores non-ULID ids', () => {
  const home = tempHome();
  make(home, ID_A, INTENT_A, NOW);

  deletePending(home, ID_A);
  deletePending(home, ID_A);
  deletePending(home, '../escape');
  assert.equal(existsSync(pendingPath(home, ID_A)), false);
});
