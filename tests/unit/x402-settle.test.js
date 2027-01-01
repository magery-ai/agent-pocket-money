import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAYMENT_REQUIRED, PAYMENT_RESPONSE, encodeHeader } from '../../src/x402/headers.mjs';
import { pickHeader } from '../../src/x402/headers.mjs';
import { readSettlement } from '../../src/x402/settle.mjs';
import { TEXT_MAX, printableLine } from '../../src/shared/printable.mjs';

const PENDING = 'settlement_pending';

const SELLER = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

/** @param {Record<string, unknown>} response */
function settled(response) {
  return { [PAYMENT_RESPONSE]: encodeHeader(response) };
}

test('a settled answer is the transaction the seller returned', () => {
  const read = readSettlement(200, settled({
    success: true,
    transaction: '0x9a2b',
    network: 'eip155:84532',
    blockExplorer: 'https://sepolia.basescan.org/tx/0x9a2b',
  }));
  assert.deepEqual(read, {
    kind: 'settled',
    transaction: '0x9a2b',
    errorReason: null,
    reason: null,
  });
});

test('a settled answer on a non-2xx status is still settled', () => {
  assert.equal(readSettlement(500, settled({ success: true, transaction: 'sig-1' })).kind, 'settled');
  assert.equal(readSettlement(402, settled({ success: true, transaction: 'sig-1' })).kind, 'settled');
});

test('an empty transaction or a pending reason is unknown, not settled', () => {
  for (const response of [
    { success: true, transaction: '' },
    { success: true },
    { success: true, transaction: null },
    { success: true, transaction: 42 },
    { success: true, transaction: '', errorReason: 'settlement_pending' },
    { success: true, errorReason: 'settlement_pending' },
    { errorReason: 'settlement_pending' },
  ]) {
    const read = readSettlement(200, settled(response));
    assert.equal(read.kind, 'unknown', JSON.stringify(response));
    assert.equal(read.transaction, null);
    assert.ok(typeof read.reason === 'string' && read.reason.length > 0, JSON.stringify(response));
  }
});

test('a failed answer keeps the seller reason', () => {
  const read = readSettlement(402, {
    ...settled({ success: false, errorReason: 'insufficient_funds' }),
    [PAYMENT_REQUIRED]: encodeHeader({ x402Version: 2, accepts: [{ scheme: 'exact' }] }),
  }, '{"error":"Payment failed","transaction":"0xdeadbeef"}');
  assert.deepEqual(read, {
    kind: 'failed',
    transaction: null,
    errorReason: 'insufficient_funds',
    reason: null,
  });
});

test('a failed answer without a reason still says failed', () => {
  for (const response of [{ success: false }, { success: false, errorReason: '' }, { success: false, errorReason: 7 }]) {
    const read = readSettlement(402, settled(response));
    assert.equal(read.kind, 'failed', JSON.stringify(response));
    assert.equal(read.errorReason, 'settlement-failed');
  }
});

test('the response header wins over a fresh challenge on the same answer', () => {
  const headers = {
    ...settled({ success: false, errorReason: 'expired' }),
    [PAYMENT_REQUIRED]: encodeHeader({ x402Version: 2, accepts: [{ scheme: 'exact' }] }),
  };
  assert.equal(readSettlement(402, headers).kind, 'failed');
});

test('no response header is an unknown outcome with a named reason', () => {
  /** @type {[number, Record<string, unknown>, string][]} */
  const cases = [
    [200, {}, 'no-settlement-response'],
    [200, { 'content-type': 'application/json' }, 'no-settlement-response'],
    [402, { [PAYMENT_REQUIRED]: encodeHeader({ x402Version: 2, accepts: [{ scheme: 'exact' }] }) }, 'second-challenge'],
    [500, {}, 'no-settlement-response'],
  ];
  for (const [status, headers, reason] of cases) {
    const read = readSettlement(status, headers);
    assert.deepEqual(read, { kind: 'unknown', transaction: null, errorReason: null, reason }, String(status));
  }
});

test('an undecodable response header is unknown, never a guess', () => {
  for (const value of [
    'not base64 !!',
    encodeHeader([1, 2, 3]),
    encodeHeader('a string'),
    encodeHeader(null),
    'A'.repeat(70 * 1024),
    '',
    Buffer.from('{"v":"?????"}').toString('base64url'),
  ]) {
    const read = readSettlement(200, { [PAYMENT_RESPONSE]: value });
    assert.equal(read.kind, 'unknown', String(value)?.slice(0, 12));
    assert.equal(read.reason, 'settlement-response-invalid');
  }
  for (const value of [undefined, 42, {}]) {
    const read = readSettlement(200, { [PAYMENT_RESPONSE]: value });
    assert.equal(read.reason, 'no-settlement-response', String(value));
  }
});

test('a success value that is not a boolean is unknown', () => {
  for (const success of ['true', 1, 0, 'yes', undefined, null]) {
    const read = readSettlement(200, settled({ success, transaction: 'x' }));
    assert.equal(read.kind, 'unknown', JSON.stringify(success));
  }
});

test('a settlement answer carries no signature material back out', () => {
  const read = readSettlement(200, settled({ success: true, transaction: '0x9a2b' }));
  assert.equal(JSON.stringify(read), '{"kind":"settled","transaction":"0x9a2b","errorReason":null,"reason":null}');
});

/** Text a seller might send that APM must not reproduce as it arrived. */
const SMUGGLED = [
  '0xabc\nsettled: 99.00 USDC',
  '0xabc\r\n\r\ntx: 0xdead',
  '0xabc\u001b[2A\u001b[2K\u001b]0;pwned\u0007',
  `0x${'a'.repeat(1000)}`,
  '0x\u{1f680}abc',
  '\u0000\u0001\u001f',
  '   ',
  '\n\t\r',
];

/**
 * The invariant every stored field needs: one line, no control character, bounded.
 * It is asserted as a shape rather than a value, because the value does not matter
 * and the shape is what keeps `history` and stdout honest.
 *
 * @param {string} text
 * @returns {void}
 */
function oneLine(text) {
  assert.ok(text.length <= TEXT_MAX, `bounded: ${text.length}`);
  assert.equal(text.includes('\n'), false, 'no newline');
  assert.equal(text.includes('\r'), false, 'no carriage return');
  assert.equal(text.includes('\u001b'), false, 'no escape');
  // eslint-disable-next-line no-control-regex
  assert.equal(/[\u0000-\u001f\u007f-\u009f]/.test(text), false, 'no control character at all');
  assert.equal(printableLine(text), text, 'and the rule is stable under itself');
}

test('a transaction id of anything but whitespace prints as one bounded line', () => {
  for (const transaction of SMUGGLED.filter((text) => text.trim() !== '')) {
    const read = readSettlement(200, settled({ success: true, transaction }));
    assert.equal(read.kind, 'settled', JSON.stringify(transaction));
    oneLine(/** @type {string} */ (read.transaction));
  }
  const nul = readSettlement(200, settled({ success: true, transaction: '\u0000\u0001\u001f' }));
  assert.equal(nul.transaction, '???', 'a NUL is not whitespace, so it shows as something');
});

test('a transaction that is only whitespace is no transaction', () => {
  for (const transaction of ['', '   ', '\n\t\r', '\u00a0 ', undefined, null, 42, {}]) {
    const read = readSettlement(200, settled({ success: true, transaction }));
    assert.equal(read.kind, 'unknown', JSON.stringify(transaction));
    assert.equal(read.reason, 'settlement-no-transaction', JSON.stringify(transaction));
    assert.equal(read.transaction, null);
  }
});

test('a failure reason of anything but whitespace prints as one bounded line', () => {
  for (const errorReason of SMUGGLED.filter((text) => text.trim() !== '')) {
    const read = readSettlement(402, settled({ success: false, errorReason }));
    assert.equal(read.kind, 'failed', JSON.stringify(errorReason));
    oneLine(/** @type {string} */ (read.errorReason));
  }
  const padded = readSettlement(402, settled({
    success: false, errorReason: 'insufficient\tbalance\n',
  }));
  assert.equal(padded.errorReason, 'insufficient?balance',
    'the reason is kept, its control characters are not');
});

test('a failure reason that is only whitespace still says failed', () => {
  for (const errorReason of ['', '   ', '\n\r', '\t', undefined, null, 7]) {
    const read = readSettlement(402, settled({ success: false, errorReason }));
    assert.equal(read.kind, 'failed', JSON.stringify(errorReason));
    assert.equal(read.errorReason, 'settlement-failed', JSON.stringify(errorReason));
  }
});

test('a pending reason is still pending when the transaction had to be sanitised', () => {
  const read = readSettlement(200, settled({
    success: true, transaction: '0x9a\n2b', errorReason: PENDING,
  }));
  assert.equal(read.kind, 'unknown');
  assert.equal(read.reason, 'settlement-pending');
});

test('pickHeader finds a name in any casing and ignores a repeated one', () => {
  const headers = { 'payment-response': 'one', 'PAYMENT-RESPONSE': 'two' };
  assert.equal(pickHeader(headers, 'PAYMENT-RESPONSE'), 'one');
  assert.equal(pickHeader(new Map([['Content-Type', 'application/json']]), 'content-type'), 'application/json');
  assert.equal(pickHeader({ other: 'x' }, 'PAYMENT-REQUIRED'), null);
  assert.equal(pickHeader(undefined, 'PAYMENT-REQUIRED'), null);
  assert.equal(pickHeader(null, 'PAYMENT-REQUIRED'), null);
  assert.equal(pickHeader([], 'PAYMENT-REQUIRED'), null);
  assert.equal(pickHeader({ 'payment-required': 42 }, 'PAYMENT-REQUIRED'), null);
  assert.equal(pickHeader({ 'payment-required': '' }, 'PAYMENT-REQUIRED'), '');
});
