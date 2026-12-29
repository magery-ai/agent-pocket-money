import { test } from 'node:test';
import assert from 'node:assert/strict';
import { utcDay, resetCountdown } from '../../src/shared/clock.mjs';

test('day is UTC and the reset countdown crosses midnight', () => {
  assert.equal(utcDay(new Date('2026-12-11T23:59:00Z')), '2026-12-11');
  assert.equal(resetCountdown(new Date('2026-12-11T23:59:00Z')), '0h 1m');
  assert.equal(resetCountdown(new Date('2026-12-11T00:00:00Z')), '24h 0m');
});
