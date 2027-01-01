import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChainError } from '../../src/shared/errors.mjs';
import { PAYMENT_REQUIRED, PAYMENT_SIGNATURE, encodeHeader } from '../../src/x402/headers.mjs';
import { httpRequest, settleTimeoutMs, probeTimeoutMs } from '../../src/x402/http.mjs';

/** @typedef {import('../../src/x402/http.mjs').FetchLike} FetchLike */
/** @typedef {import('../../src/x402/http.mjs').RequestInitLike} RequestInitLike */
/** @typedef {import('../../src/x402/http.mjs').SellerResponse} SellerResponse */

const ENDPOINT = 'https://seller.test/premium';
const CHALLENGE = { x402Version: 2, accepts: [] };

/**
 * A seller's answer, in the shape `httpRequest` reads: headers as pairs, body as
 * text behind `text()`.
 *
 * @param {number} status
 * @param {Record<string, string>} [headers]
 * @param {string} [text]
 * @returns {SellerResponse}
 */
function response(status, headers = {}, text = '') {
  return { status, headers: Object.entries(headers), body: null, text: async () => text };
}

/**
 * A fetch double that records what was asked. Every test here is about the request
 * we make or the answer we read, so neither needs a live socket.
 *
 * @param {SellerResponse | (() => SellerResponse)} [answer]
 * @returns {{ calls: { url: string, init: RequestInitLike }[], fetchImpl: FetchLike }}
 */
function recorder(answer) {
  /** @type {{ url: string, init: RequestInitLike }[]} */
  const calls = [];
  const fetchImpl = async (/** @type {string} */ url, /** @type {RequestInitLike} */ init) => {
    calls.push({ url, init });
    return typeof answer === 'function' ? answer() : (answer ?? response(
      402,
      { [PAYMENT_REQUIRED]: encodeHeader(CHALLENGE) },
      '{}',
    ));
  };
  return { calls, fetchImpl: /** @type {FetchLike} */ (fetchImpl) };
}

/** @param {RequestInitLike} init */
function sentHeaders(init) {
  return /** @type {Record<string, string>} */ (init.headers ?? {});
}

test('a GET sends no body and only the v2 request headers', async () => {
  const { calls, fetchImpl } = recorder();
  await httpRequest({ url: ENDPOINT, fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, ENDPOINT);
  const init = calls[0].init;
  assert.equal(init.method, 'GET');
  assert.equal(init.body, undefined);
  assert.equal(init.redirect, 'manual');
  assert.ok(init.signal);
  assert.deepEqual(Object.keys(sentHeaders(init)).map((k) => k.toLowerCase()), ['accept']);
  assert.equal(sentHeaders(init).Accept, 'application/json, */*');
});

test('a POST carries the body as UTF-8 text and its content type', async () => {
  const { calls, fetchImpl } = recorder();
  await httpRequest({ url: ENDPOINT, method: 'POST', body: '{"q":"ünïcode"}', fetchImpl });
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.body, '{"q":"ünïcode"}');
  assert.equal(sentHeaders(calls[0].init)['content-type'], 'text/plain;charset=UTF-8');
});

test('the payment header is written under its v2 name and never as X-PAYMENT', async () => {
  const { calls, fetchImpl } = recorder();
  const signature = { x402Version: 2, accepted: { scheme: 'exact' }, payload: { transaction: 'abc' } };
  await httpRequest({
    url: ENDPOINT,
    headers: { [PAYMENT_SIGNATURE]: encodeHeader(signature) },
    fetchImpl,
  });
  const sent = sentHeaders(calls[0].init);
  assert.equal(sent[PAYMENT_SIGNATURE], encodeHeader(signature));
  assert.equal(Object.keys(sent).some((k) => k.toUpperCase().startsWith('X-PAYMENT')), false);
});

test('the answer is status, headers, body and whether a redirect happened', async () => {
  const seen = await httpRequest({
    url: ENDPOINT,
    fetchImpl: async () => response(200, { 'content-type': 'application/json', [PAYMENT_REQUIRED]: 'x' }, '{"a":1}'),
  });
  assert.equal(seen.status, 200);
  assert.equal(seen.bodyText, '{"a":1}');
  assert.equal(seen.truncated, false);
  assert.equal(seen.redirected, false);
  assert.equal(seen.location, null);
  assert.equal(seen.headers.get(PAYMENT_REQUIRED), 'x');
  assert.equal(seen.headers.get('content-TYPE'), 'application/json');

  const { fetchImpl: moved } = recorder(response(302, { location: 'https://other.test/x' }));
  const answer = await httpRequest({ url: ENDPOINT, fetchImpl: moved });
  assert.equal(answer.status, 302);
  assert.equal(answer.redirected, true);
  assert.equal(answer.location, 'https://other.test/x');

  const silent = await httpRequest({ url: ENDPOINT, fetchImpl: async () => ({ status: 204, headers: [] }) });
  assert.equal(silent.bodyText, '');
});

test('the body is capped at one mebibyte and says so', async () => {
  const huge = 'x'.repeat(1024 * 1024 + 4096);
  const capped = await httpRequest({ url: ENDPOINT, fetchImpl: async () => response(200, {}, huge) });
  assert.equal(Buffer.byteLength(capped.bodyText, 'utf8'), 1024 * 1024);
  assert.equal(capped.truncated, true);

  const streamed = await httpRequest({
    url: ENDPOINT,
    fetchImpl: async () => ({
      status: 200,
      headers: [],
      body: (async function* () {
        for (let i = 0; i < 200; i += 1) yield Buffer.alloc(8 * 1024, 'y');
      })(),
    }),
  });
  assert.equal(streamed.truncated, true);
  assert.equal(Buffer.byteLength(streamed.bodyText, 'utf8'), 1024 * 1024);
});

test('a body that splits a multibyte character across the cap stays decodable', async () => {
  const bytes = Buffer.concat([Buffer.alloc(1024 * 1024 - 1, 0x61), Buffer.from('éé', 'utf8')]);
  const read = await httpRequest({
    url: ENDPOINT,
    fetchImpl: async () => ({ status: 200, headers: [], body: (async function* () { yield bytes; })() }),
  });
  assert.equal(read.truncated, true);
  assert.equal(read.bodyText.startsWith('a'.repeat(1024 * 1024 - 1)), true);
  assert.equal(read.bodyText.length, 1024 * 1024, 'the cut character becomes one replacement character');
  assert.equal(read.bodyText.endsWith('\uFFFD'), true);
});

test('a transport failure is a named chain error without the seller body', async () => {
  await assert.rejects(
    () => httpRequest({
      url: ENDPOINT,
      fetchImpl: async () => { throw new TypeError('fetch failed: ECONNREFUSED'); },
    }),
    (error) => {
      assert.ok(error instanceof ChainError);
      assert.equal(error.reason, 'http-transport');
      assert.match(error.message, /seller.test/);
      assert.equal(error.message.includes('ECONNREFUSED'), false);
      assert.equal(JSON.stringify(error.detail).includes('ECONNREFUSED'), false);
      return true;
    },
  );
});

test('a timeout aborts the request and is named', async () => {
  let aborted = false;
  // Nothing here holds the event loop: no socket, no timer of its own. APM has to arm the
  // timeout itself, because an unref'd one (AbortSignal.timeout) dies with the drained loop.
  const slow = (
    /** @type {string} */ _url,
    /** @type {RequestInitLike} */ init,
  ) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      aborted = true;
      reject(new Error('aborted'));
    });
  });
  await assert.rejects(
    () => httpRequest({ url: ENDPOINT, fetchImpl: /** @type {FetchLike} */ (slow), timeoutMs: 5 }),
    (error) => {
      assert.ok(error instanceof ChainError);
      assert.equal(error.reason, 'http-timeout');
      return true;
    },
  );
  assert.equal(aborted, true);
});

test('a finished request leaves no timer holding the process open', async () => {
  await httpRequest({ url: ENDPOINT, fetchImpl: recorder().fetchImpl, timeoutMs: 60_000 });
  const held = process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout');
  assert.deepEqual(held, [], 'an uncleared timeout makes `pay` idle for the rest of its window');
});

test('a response that is not a shape we can read is a chain error', async () => {
  for (const value of [undefined, null, 42, 'text', {}]) {
    const answer = /** @type {SellerResponse} */ (/** @type {unknown} */ (value));
    await assert.rejects(
      () => httpRequest({ url: ENDPOINT, fetchImpl: async () => answer }),
      (error) => {
        assert.ok(error instanceof ChainError);
        assert.equal(error.reason, 'http-invalid-response');
        return true;
      },
      String(value),
    );
  }
});

test('the timeouts are short enough to hold the lock and long enough to settle', () => {
  assert.equal(probeTimeoutMs(), 15_000);
  assert.equal(settleTimeoutMs(60), 60_000 + 15_000);
  assert.equal(settleTimeoutMs(600), 120_000);
  assert.equal(settleTimeoutMs(0), 75_000);
  assert.equal(settleTimeoutMs(undefined), 75_000);
});
