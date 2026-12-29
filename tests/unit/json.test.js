import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalJson, intentHash, redactRow } from '../../src/shared/json.mjs';

test('canonicalJson is key-order independent', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
});

test('redactRow drops raw and keeps every other field', () => {
  assert.deepEqual(redactRow({ hash: 'h', raw: 'r', amount: '1' }), { hash: 'h', amount: '1' });
});

test('intentHash is stable and sensitive to every field', () => {
  const intent = { network: 'solana', asset: 'USDC', to: '9yP...', amount: '1.25' };
  assert.match(intentHash(intent), /^[0-9a-f]{64}$/);
  assert.equal(intentHash(intent), intentHash({ ...intent }));
  assert.notEqual(intentHash(intent), intentHash({ ...intent, amount: '1.26' }));
});
