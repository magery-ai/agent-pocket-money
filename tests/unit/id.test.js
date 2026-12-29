import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newUlid } from '../../src/shared/id.mjs';

test('ulid is 26 Crockford chars and sorts by millisecond', () => {
  const a = newUlid(new Date('2026-12-11T00:00:00.000Z'));
  const b = newUlid(new Date('2026-12-11T00:00:01.000Z'));
  assert.match(a, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.ok(a < b);
});
