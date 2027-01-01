import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  InternalError, LockHeld, OfferRefused, PolicyDenied, UnknownOutcome, UsageError,
} from '../../src/shared/errors.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';

test('maps each error class to its exit code', () => {
  assert.equal(exitCodeFor(new UsageError('usage', 'bad flag')), 2);
  assert.equal(exitCodeFor(new LockHeld('lock-held', 'busy')), 10);
  assert.equal(exitCodeFor(new PolicyDenied('per-send-limit', 'denied')), 3);
  assert.equal(exitCodeFor(new PolicyDenied('daily-limit', 'denied')), 4);
  const refused = new OfferRefused('unknown-network', 'offer refused: another network');
  assert.equal(exitCodeFor(refused), 14, 'an offer we will not pay is its own code');
  assert.equal(exitCodeFor(new InternalError('internal', 'bug')), 1);
  assert.equal(exitCodeFor(new Error('unexpected')), 1);
});

test('14 refuses an offer and 5 reports an unseen outcome', () => {
  // The line between them is the signature: 14 promises nothing was signed.
  assert.notEqual(exitCodeFor(new OfferRefused('second-challenge', 'offer refused: x')),
    exitCodeFor(new UnknownOutcome('unknown', 'the paid request was not answered')));
  assert.equal(exitCodeFor(new UnknownOutcome('unknown', 'x')), 5);
});
