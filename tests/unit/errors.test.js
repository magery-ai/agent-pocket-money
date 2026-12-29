import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UsageError, LockHeld, PolicyDenied, InternalError } from '../../src/shared/errors.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';

test('maps each error class to its exit code', () => {
  assert.equal(exitCodeFor(new UsageError('usage', 'bad flag')), 2);
  assert.equal(exitCodeFor(new LockHeld('lock-held', 'busy')), 10);
  assert.equal(exitCodeFor(new PolicyDenied('per-send-limit', 'denied')), 3);
  assert.equal(exitCodeFor(new PolicyDenied('daily-limit', 'denied')), 4);
  assert.equal(exitCodeFor(new InternalError('internal', 'bug')), 1);
  assert.equal(exitCodeFor(new Error('unexpected')), 1);
});
