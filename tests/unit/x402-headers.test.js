import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HEADER_MAX_BYTES, PAYMENT_REQUIRED, PAYMENT_RESPONSE, PAYMENT_SIGNATURE,
  decodeHeader, encodeHeader, pickHeader, responseHeaders,
} from '../../src/x402/headers.mjs';

const OFFER = {
  x402Version: 2,
  accepts: [{ scheme: 'exact', network: 'eip155:84532', amount: '50000' }],
};

/** @param {Buffer} bytes */
const b64 = (bytes) => bytes.toString('base64');

test('the three names are the v2 ones, in their canonical case', () => {
  assert.equal(PAYMENT_REQUIRED, 'PAYMENT-REQUIRED');
  assert.equal(PAYMENT_SIGNATURE, 'PAYMENT-SIGNATURE');
  assert.equal(PAYMENT_RESPONSE, 'PAYMENT-RESPONSE');
});

test('a header value is compact JSON in standard base64', () => {
  const encoded = encodeHeader(OFFER);
  assert.match(encoded, /^[A-Za-z0-9+/]+={0,2}$/);
  assert.equal(encoded.includes('\n'), false);
  assert.equal(encoded.includes(' '), false);
  assert.deepEqual(decodeHeader(encoded), OFFER);
});

test('encoding matches what the seller side would write', () => {
  assert.equal(encodeHeader({ a: 1 }), b64(Buffer.from('{"a":1}', 'utf8')));
  assert.equal(encodeHeader({ a: 'é' }), b64(Buffer.from('{"a":"é"}', 'utf8')));
});

test('padding is optional and both forms decode', () => {
  const padded = encodeHeader({ a: 'ab' });
  assert.ok(padded.endsWith('=') === false || padded.length % 4 === 0);
  assert.deepEqual(decodeHeader(padded.replace(/=+$/, '')), { a: 'ab' });
});

test('the url-safe alphabet is not a v2 header', () => {
  const standard = b64(Buffer.from(JSON.stringify({ a: '௿' }), 'utf8'));
  assert.equal(standard, 'eyJhIjoi4K+/In0=');
  const urlSafe = standard.replace(/\+/g, '-').replace(/\//g, '_');
  assert.deepEqual(decodeHeader(standard), { a: '௿' });
  assert.equal(decodeHeader(urlSafe), null);
});

test('junk that base64-decodes to junk is refused, not thrown', () => {
  const cases = [
    '',
    '!!!!',
    'aGVhZGVyIHZhbHVlIHRoYXQgaXMgbm90IGpzb24=',
    b64(Buffer.from('[1,2,3]')),
    b64(Buffer.from('null')),
    b64(Buffer.from('42')),
    b64(Buffer.from('"a string"')),
    b64(Buffer.from('{"broken":')),
    b64(Buffer.from([0xff, 0xfe, 0xfd])),
    Buffer.alloc(HEADER_MAX_BYTES + 1, 0x41).toString('base64'),
  ];
  for (const value of cases) {
    assert.equal(decodeHeader(value), null, value.slice(0, 12));
  }
});

test('a non-string header value is not an offer', () => {
  for (const value of [undefined, null, 42, {}, [], true]) {
    assert.equal(decodeHeader(/** @type {unknown} */ (value)), null);
  }
});

test('an oversized value is refused before it is decoded', () => {
  const huge = JSON.stringify({ blob: 'x'.repeat(HEADER_MAX_BYTES * 2) });
  const encoded = encodeHeader(JSON.parse(huge));
  assert.ok(encoded.length > HEADER_MAX_BYTES);
  assert.equal(decodeHeader(encoded), null);
});

test('pickHeader finds a name whatever case the seller used', () => {
  for (const name of ['PAYMENT-REQUIRED', 'payment-required', 'Payment-Required']) {
    assert.equal(pickHeader({ [name]: 'value' }, PAYMENT_REQUIRED), 'value');
  }
  assert.equal(pickHeader(new Headers({ 'payment-required': 'value' }), PAYMENT_REQUIRED), 'value');
  assert.equal(pickHeader(new Map([['payment-required', 'value']]), PAYMENT_REQUIRED), 'value');
  assert.equal(pickHeader([['payment-required', 'value']], PAYMENT_REQUIRED), 'value');
});

test('pickHeader takes the first string value and ignores the rest', () => {
  assert.equal(pickHeader({ 'x-a': 'one', 'X-A': 'two' }, 'x-a'), 'one');
  assert.equal(pickHeader([['x-a', 42], ['X-A', 'two']], 'x-a'), 'two');
  assert.equal(pickHeader({ 'x-a': {} }, 'x-a'), null);
});

test('pickHeader does not invent a value from a broken shape', () => {
  for (const headers of [undefined, null, 'nope', 42, [], ['x-a'], [['x-a']], [{ a: 1 }]]) {
    assert.equal(pickHeader(/** @type {unknown} */ (headers), PAYMENT_RESPONSE), null);
  }
});

test('the v1 names find nothing in a v2 response', () => {
  const headers = { 'X-PAYMENT': encodeHeader(OFFER), 'X-PAYMENT-RESPONSE': '{"success":true}' };
  assert.equal(pickHeader(headers, PAYMENT_REQUIRED), null);
  assert.equal(pickHeader(headers, PAYMENT_SIGNATURE), null);
  assert.equal(pickHeader(headers, PAYMENT_RESPONSE), null);
});

test('responseHeaders turns anything into something pickHeader can read', () => {
  const cases = [
    { 'payment-response': 'value' },
    [['payment-response', 'value']],
    new Headers({ 'payment-response': 'value' }),
    new Map([['payment-response', 'value']]),
  ];
  for (const value of cases) {
    const seen = responseHeaders(/** @type {unknown} */ (value));
    assert.ok(seen instanceof Headers);
    assert.equal(pickHeader(seen, PAYMENT_RESPONSE), 'value');
  }
});

test('responseHeaders survives headers it cannot build', () => {
  for (const value of [undefined, null, 'nope', 42, { a: {} }]) {
    const seen = responseHeaders(/** @type {unknown} */ (value));
    assert.ok(seen instanceof Headers);
    assert.equal(pickHeader(seen, PAYMENT_REQUIRED), null);
  }
});
