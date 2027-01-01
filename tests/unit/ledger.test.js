import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  expiredRow,
  failedRow,
  revokedRow,
  settledRow,
  signedRow,
  validateRow,
} from '../../src/ledger/schema.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { InternalError } from '../../src/shared/errors.mjs';
import { ledgerPath } from '../../src/shared/paths.mjs';
import { TEXT_MAX } from '../../src/shared/printable.mjs';

/** Crockford base32 ULIDs: 26 characters, no I, L, O or U. */
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const ID_C = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const ID_D = '01ARZ3NDEKTSV4RRFFQ69G5FAY';
const DAY = '2026-12-11';
const TS = `${DAY}T23:59:00.000Z`;

/** A fresh, isolated home per test; the real home is never used. */
function tempHome() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-ledger-'));
}

/**
 * @param {Record<string, unknown>} [overrides]
 * @returns {import('../../src/ledger/schema.mjs').SignedFields}
 */
function signedFields(overrides = {}) {
  return /** @type {import('../../src/ledger/schema.mjs').SignedFields} */ ({
    id: ID_A,
    ts: TS,
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    to: 'destination',
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'signature',
    raw: 'bytes',
    ...overrides,
  });
}

/** @param {string} id */
function resolutionFields(id) {
  return { id, ts: '2026-12-12T00:01:00.000Z', ref: ID_A };
}

test('signedRow derives the UTC day and validates its id', () => {
  const row = signedRow(signedFields());
  assert.equal(row.v, 1);
  assert.equal(row.type, 'signed');
  assert.equal(row.day, DAY);
  assert.equal('approvalId' in row, false);
  assert.equal(signedRow(signedFields({ approvalId: ID_B })).approvalId, ID_B);
  assert.throws(() => signedRow(signedFields({ id: 'short' })), InternalError);
  assert.throws(() => signedRow(signedFields({ id: ID_A.toLowerCase() })), InternalError);
  assert.throws(() => signedRow(signedFields({ ts: 'not a date' })), InternalError);
});

test('signedRow accepts a matching day and rejects a mismatched one', () => {
  assert.equal(signedRow(signedFields({ day: DAY })).day, DAY);
  assert.throws(() => signedRow(signedFields({ day: '2026-12-12' })), InternalError);
});

test('a signed row requires a cluster and a legacy row reads as testnet', () => {
  assert.throws(
    () => signedRow(signedFields({ cluster: /** @type {any} */ (undefined) })),
    (e) => e instanceof InternalError && e.detail.field === 'cluster',
  );
  const home = tempHome();
  const legacy = { ...signedRow(signedFields()), cluster: undefined };
  delete legacy.cluster;
  assert.doesNotThrow(() => validateRow(legacy));
  const path = ledgerPath(home);
  writeFileSync(path, `${JSON.stringify(legacy)}\n`);
  const [row] = readRows(home);
  assert.equal(/** @type {{ cluster?: string } | undefined} */ (/** @type {unknown} */ (row))?.cluster, 'testnet');
  assert.equal(readFileSync(path, 'utf8'), `${JSON.stringify(legacy)}\n`);
  assert.throws(
    () => validateRow({ ...signedRow(signedFields()), cluster: 'devnet' }),
    (e) => e instanceof InternalError && e.detail.field === 'cluster',
  );
});

test('resolution constructors carry exactly the reference row fields', () => {
  assert.deepEqual(
    settledRow({ ...resolutionFields(ID_B), hash: 'h2' }),
    { v: 1, id: ID_B, type: 'settled', ts: '2026-12-12T00:01:00.000Z', ref: ID_A, hash: 'h2' },
  );
  assert.deepEqual(
    failedRow({ ...resolutionFields(ID_C), error: 'rejected' }),
    { v: 1, id: ID_C, type: 'failed', ts: '2026-12-12T00:01:00.000Z', ref: ID_A, error: 'rejected' },
  );
  assert.deepEqual(
    expiredRow({ ...resolutionFields(ID_D), reason: 'blockhash expired' }),
    { v: 1, id: ID_D, type: 'expired', ts: '2026-12-12T00:01:00.000Z', ref: ID_A, reason: 'blockhash expired' },
  );
});

test('validateRow enforces the shared row shape', () => {
  const base = signedRow(signedFields());
  assert.doesNotThrow(() => validateRow(base));
  assert.throws(() => validateRow({ ...base, v: 2 }), InternalError);
  assert.throws(() => validateRow({ ...base, day: '2026-12-12' }), InternalError);
  assert.throws(() => validateRow({ ...base, network: 'ethereum' }), InternalError);
  assert.throws(() => validateRow({ ...base, asset: 'DOGE' }), InternalError);
  assert.throws(() => validateRow({ ...base, amount: '1.1234567' }), InternalError);
  assert.throws(() => validateRow({ ...base, type: 'unknown' }), InternalError);
  assert.throws(() => validateRow({ ...base, cluster: 'devnet' }), InternalError);
  const settled = settledRow({ ...resolutionFields(ID_B), hash: 'h2' });
  assert.throws(() => validateRow({ ...settled, ref: 'nope' }), InternalError);
  assert.throws(() => validateRow({ ...settled, type: 'failed' }), InternalError);
});

test('a resolution row keeps one printable line and a terms row keeps its bytes', () => {
  /** @type {Record<string, unknown>} */
  const base = { v: 1, id: ID_B, ts: TS, ref: ID_A };
  const long = 'x'.repeat(TEXT_MAX + 1);
  const hostile = [
    { ...base, type: 'settled', hash: '0xabc\npaid: 99 USDC' },
    { ...base, type: 'settled', hash: '0xabc\u001b[31m' },
    { ...base, type: 'settled', hash: ` 0xabc` },
    { ...base, type: 'settled', hash: '' },
    { ...base, type: 'settled', hash: undefined },
    { ...base, type: 'settled', hash: long },
    { ...base, type: 'failed', error: 'reverted\r\nby node' },
    { ...base, type: 'failed', error: long },
    { ...base, type: 'expired', reason: 'blockhash\nexpired' },
    { ...base, type: 'revoked', reason: 'manual\u0000' },
  ];
  for (const row of hostile) {
    assert.throws(() => validateRow(row), InternalError, JSON.stringify(row));
  }

  assert.doesNotThrow(() => validateRow({ ...base, type: 'settled', hash: 'x'.repeat(TEXT_MAX) }));
  assert.doesNotThrow(() => validateRow(settledRow({ ...resolutionFields(ID_B), hash: '0x9a2b' })));
  assert.doesNotThrow(() => validateRow(failedRow({ ...resolutionFields(ID_B), error: 'reverted' })));
  assert.doesNotThrow(() => validateRow(revokedRow({ ...resolutionFields(ID_B), reason: 'manual' })));

  // The rule is for a printed line, not for stored bytes: a signed row keeps a whole
  // transaction as base64, and it is long and never shown.
  const bytes = Buffer.from('0a'.repeat(900), 'hex').toString('base64');
  assert.doesNotThrow(() => validateRow(signedRow(signedFields({ hash: '0x9a2b', raw: bytes }))),
    'a terms row is not a line');
});

test('appendRow creates a 0600 file, one newline-terminated line at a time', () => {
  const home = join(tempHome(), 'nested', 'state');
  const first = signedRow(signedFields());
  const second = settledRow({ ...resolutionFields(ID_B), hash: 'h2' });

  appendRow(home, first);

  const path = ledgerPath(home);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readFileSync(path, 'utf8'), `${JSON.stringify(first)}\n`);

  appendRow(home, second);
  assert.equal(
    readFileSync(path, 'utf8'),
    `${JSON.stringify(first)}\n${JSON.stringify(second)}\n`,
  );
});

test('readRows returns rows in order and ignores a torn final line', () => {
  const home = tempHome();
  const first = signedRow(signedFields());
  const second = settledRow({ ...resolutionFields(ID_B), hash: 'h2' });
  appendRow(home, first);
  appendRow(home, second);

  const path = ledgerPath(home);
  appendFileSync(path, JSON.stringify(second).slice(0, 12));
  const before = readFileSync(path, 'utf8');

  assert.deepEqual(readRows(home), [first, second]);
  assert.equal(readFileSync(path, 'utf8'), before);
});

test('readRows refuses a torn first and only line and leaves it untouched', () => {
  const home = tempHome();
  const path = ledgerPath(home);
  const torn = JSON.stringify(signedRow(signedFields())).slice(0, 20);
  writeFileSync(path, torn);

  assert.deepEqual(readRows(home), []);
  assert.equal(readFileSync(path, 'utf8'), torn);
});

test('readRows treats blank and malformed lines as inert', () => {
  const home = tempHome();
  const good = signedRow(signedFields());
  const path = ledgerPath(home);
  const body = [
    JSON.stringify(good),
    '',
    'not json',
    JSON.stringify({ v: 1, id: good.id, type: 'bogus' }),
    '   ',
  ].join('\n') + '\n';
  writeFileSync(path, body);

  assert.deepEqual(readRows(home), [good]);
  assert.equal(readFileSync(path, 'utf8'), body);
});

test('readRows returns no rows for a missing ledger', () => {
  assert.deepEqual(readRows(tempHome()), []);
});

test('revokedRow makes a revoked resolution shaped exactly like an expired one', () => {
  const fields = { ...resolutionFields(ID_D), reason: 'payee revoked by the human' };
  assert.deepEqual(
    revokedRow(fields),
    {
      v: 1,
      id: ID_D,
      type: 'revoked',
      ts: '2026-12-12T00:01:00.000Z',
      ref: ID_A,
      reason: 'payee revoked by the human',
    },
  );
  assert.doesNotThrow(() => validateRow(revokedRow(fields)));
});

test('a revoked row needs a reason, like an expired one', () => {
  const row = revokedRow({ ...resolutionFields(ID_D), reason: 'manual' });
  assert.doesNotThrow(() => validateRow(row));
  assert.throws(() => validateRow({ ...row, reason: '' }), InternalError);
  assert.throws(() => validateRow({ ...row, reason: 7 }), InternalError);
  assert.throws(() => validateRow({ ...row, ref: 'nope' }), InternalError);
  assert.throws(() => revokedRow({ ...resolutionFields(ID_D), reason: '' }), InternalError);
});
