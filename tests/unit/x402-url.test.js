import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UsageError } from '../../src/shared/errors.mjs';
import { canonical, checkedEndpoint, hostOf } from '../../src/shared/url.mjs';

/**
 * @param {unknown} text
 * @param {'mainnet'|'testnet'} [cluster]
 */
function check(text, cluster = 'testnet') {
  return checkedEndpoint(text, cluster);
}

/** @param {unknown} text @param {'mainnet'|'testnet'} [cluster] */
function refusal(text, cluster) {
  let caught = null;
  try {
    check(text, cluster);
  } catch (error) {
    assert.ok(error instanceof UsageError, String(error));
    caught = error;
  }
  assert.ok(caught, `expected a refusal for ${String(text)}`);
  return String(caught.message);
}

test('an https endpoint is taken on either cluster', () => {
  assert.deepEqual(check('https://seller.test/premium'), {
    url: 'https://seller.test/premium', host: 'seller.test', secure: true,
  });
  assert.equal(check('https://seller.test/premium', 'mainnet').secure, true);
});

test('the canonical form drops the query and the fragment', () => {
  assert.equal(check('https://seller.test/premium?key=secret#frag').url, 'https://seller.test/premium');
  assert.equal(check('https://seller.test/premium?a=1&b=2').url, 'https://seller.test/premium');
  assert.equal(check('https://seller.test/a/b/c?x').url, 'https://seller.test/a/b/c');
});

test('the canonical form keeps the path and normalizes the host', () => {
  assert.equal(check('HTTPS://Seller.Test/PayMe').url, 'https://seller.test/PayMe');
  assert.equal(check('https://seller.test').url, 'https://seller.test/');
  assert.equal(check('https://seller.test:8443/x').host, 'seller.test:8443');
  assert.equal(check('https://seller.test/a%20b').url, 'https://seller.test/a%20b');
});

test('loopback http is allowed on testnet, with the port kept', () => {
  assert.deepEqual(check('http://localhost:8080/x'), {
    url: 'http://localhost:8080/x', host: 'localhost:8080', secure: false,
  });
  assert.equal(check('http://127.0.0.1/x').secure, false);
});

test('plaintext is refused where it is not loopback, and everywhere on mainnet', () => {
  /** @type {[string, 'mainnet' | 'testnet'][]} */
  const cases = [
    ['http://seller.test/x', 'testnet'],
    ['http://127.0.0.2/x', 'testnet'],
    ['http://[::1]:3000/x', 'testnet'],
    ['http://localhost/x', 'mainnet'],
    ['http://seller.test/x', 'mainnet'],
  ];
  for (const [text, cluster] of cases) {
    assert.match(refusal(text, cluster), /http is only allowed/);
  }
});

test('a url that carries credentials is refused without repeating them', () => {
  for (const text of ['https://user:pw@seller.test/x', 'https://user@seller.test/x', 'https://:pw@seller.test/x']) {
    const message = refusal(text, 'testnet');
    assert.match(message, /credentials/);
    assert.equal(message.includes('pw'), false);
    assert.equal(message.includes('user'), false);
  }
});

test('another scheme is refused by name, not by echoing the url', () => {
  const cases = [
    ['ftp://seller.test/x', 'ftp'],
    ['file:///etc/passwd', 'file'],
    ['ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', 'ipfs'],
    ['data:application/json,{}', 'data'],
    ['ws://seller.test/x', 'ws'],
  ];
  for (const [text, scheme] of cases) {
    const message = refusal(text, 'testnet');
    assert.match(message, new RegExp(`not ${scheme}$`), message);
    assert.equal(message.includes('/x'), false, text);
  }
  assert.match(refusal('javascript:alert(1)', 'testnet'), /not javascript/);
});

test('text that is not an absolute url is a usage error', () => {
  for (const text of ['seller.test/x', '/premium', '', '   ', 'https://', 'https://%', 'not a url']) {
    assert.match(refusal(text, 'testnet'), /url/, text);
  }
});

test('text that is not text at all is a usage error too', () => {
  for (const text of [undefined, null, 42, {}, [], true, new URL('https://seller.test/x')]) {
    assert.equal(refusal(/** @type {unknown} */ (text), 'testnet'), 'usage: pay needs a url');
  }
});

test('canonical leaves what it cannot parse alone', () => {
  assert.equal(canonical('https://seller.test/x?a=1'), 'https://seller.test/x');
  assert.equal(canonical('not a url'), 'not a url');
  assert.equal(canonical(undefined), '');
  assert.equal(canonical(null), '');
  assert.equal(canonical(new URL('https://seller.test/y#z')), 'https://seller.test/y');
});

test('hostOf answers with a host or a plain unknown, never a path', () => {
  assert.equal(hostOf('https://seller.test/premium?key=secret'), 'seller.test');
  assert.equal(hostOf('http://localhost:8080/x'), 'localhost:8080');
  for (const text of [undefined, null, 'nope', 42, {}]) {
    assert.equal(hostOf(/** @type {unknown} */ (text)), 'unknown host');
  }
  assert.equal(hostOf('https://seller.test/secret-token'), 'seller.test');
});
