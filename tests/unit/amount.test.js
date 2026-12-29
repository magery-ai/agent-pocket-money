import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, formatAmount, normalizeAmount } from '../../src/shared/amount.mjs';
import { UsageError } from '../../src/shared/errors.mjs';

test('parses and normalizes decimals per asset', () => {
  assert.equal(parseAmount('1.25', 6), 1_250_000n);
  assert.equal(parseAmount('1.2500', 6), 1_250_000n);
  assert.equal(normalizeAmount('1.2500', 6), '1.25');
  assert.equal(parseAmount('0.000000001', 9), 1n);
  assert.equal(formatAmount(1_250_000n, 6), '1.25');
  assert.equal(formatAmount(0n, 6), '0');
});

test('refuses invalid amounts', () => {
  for (const bad of ['', '-1', '+1', '1,25', '1.2345678', '1e3', ' 1']) {
    assert.throws(() => parseAmount(bad, 6), /usage/);
  }
});

test('rejects whitespace, dotted and over-precise forms', () => {
  for (const bad of ['1 ', ' 1 ', '1\n', '1.', '.5', '1.0000001', '--1', '0x10', '1 2']) {
    assert.throws(() => parseAmount(bad, 6), UsageError);
  }
});

test('pins the canonical decimal form', () => {
  assert.equal(normalizeAmount('0', 6), '0');
  assert.equal(normalizeAmount('0.000000', 6), '0');
  assert.equal(normalizeAmount('0001.2500', 6), '1.25');
  assert.equal(normalizeAmount('1', 0), '1');
  assert.equal(parseAmount('1', 0), 1n);
  assert.equal(formatAmount(1n, 9), '0.000000001');
  assert.equal(formatAmount(1_000_000n, 6), '1');
  assert.equal(formatAmount(10n, 1), '1');
  assert.throws(() => parseAmount('1.5', 0), UsageError);
  assert.throws(() => parseAmount('1.5', -1), UsageError);
  assert.throws(() => formatAmount(-1n, 6), UsageError);
});

test('usage errors carry the stable reason token and prefixed message', () => {
  assert.throws(() => parseAmount('-1', 6), (error) => {
    assert.ok(error instanceof UsageError);
    assert.equal(error.reason, 'usage');
    assert.match(error.message, /^usage: /);
    return true;
  });
});
