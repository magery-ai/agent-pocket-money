import { ChainError } from '../shared/errors.mjs';
import { hostOf } from '../shared/url.mjs';
import { readBody } from './body.mjs';
import { transportFailure } from './http-failure.mjs';
import { pickHeader, responseHeaders } from './headers.mjs';

/**
 * The HTTP seam for `pay` (design: x402 §3, §7). One request shape: no redirects
 * followed, a capped body, a timeout that always ends. Following a redirect is
 * refused rather than done, because a redirect can change the seller and this
 * request carries money. The timeout is APM's own ref'd timer: an unref'd one
 * (AbortSignal.timeout's) disappears with the event loop if the transport holds
 * nothing, and a request that outlives its timeout is a request nobody answered.
 */

const PROBE_TIMEOUT_MS = 15_000;
const SETTLE_EXTRA_MS = 15_000;
const SETTLE_TIMEOUT_CAP_MS = 120_000;
const DEFAULT_SETTLE_SECONDS = 60;

/**
 * @typedef {object} HttpResponse
 * @property {number} status
 * @property {Headers} headers
 * @property {string} bodyText
 * @property {boolean} truncated
 * @property {boolean} redirected
 * @property {string | null} location
 */

/**
 * What a seller's answer has to look like: a status, headers, and either a byte
 * stream or a `text()`. A whole `Response` is not required, which is what lets the
 * suite hand over a literal instead of a mock class.
 *
 * @typedef {object} SellerResponse
 * @property {number} [status]
 * @property {unknown} [headers]
 * @property {unknown} [body]
 * @property {(() => Promise<string>)} [text]
 * @property {boolean} [redirected]
 */

/**
 * @typedef {object} RequestInitLike
 * @property {string} [method]
 * @property {Record<string, string>} [headers]
 * @property {string} [body]
 * @property {string} [redirect]
 * @property {AbortSignal} [signal]
 */

/**
 * @typedef {(url: string, init: RequestInitLike) => Promise<SellerResponse>} FetchLike
 */

/**
 * How long a probe may take. The state lock is held across a payment, so every
 * timeout here also bounds how long a wallet is unavailable.
 *
 * @returns {number}
 */
export function probeTimeoutMs() {
  return PROBE_TIMEOUT_MS;
}

/**
 * How long a paid request may take: the seller's own settlement window plus the
 * time to write the answer, capped. A request that outlives the cap is one whose
 * outcome APM would not be able to see either way.
 *
 * @param {unknown} maxTimeoutSeconds
 * @returns {number}
 */
export function settleTimeoutMs(maxTimeoutSeconds) {
  const seconds = Number.isInteger(maxTimeoutSeconds) && /** @type {number} */ (maxTimeoutSeconds) > 0
    ? /** @type {number} */ (maxTimeoutSeconds)
    : DEFAULT_SETTLE_SECONDS;
  return Math.min(Math.min(seconds, 600) * 1000 + SETTLE_EXTRA_MS, SETTLE_TIMEOUT_CAP_MS);
}

/**
 * @param {object} args
 * @param {string} args.url the endpoint, already checked by the caller
 * @param {'GET'|'POST'} [args.method]
 * @param {string} [args.body] sent only on a POST
 * @param {Record<string, string>} [args.headers]
 * @param {FetchLike} args.fetchImpl injected, so the suite is offline
 * @param {number} [args.timeoutMs]
 * @returns {Promise<HttpResponse>}
 */
export async function httpRequest(args) {
  const { url, method = 'GET', body, headers = {}, fetchImpl, timeoutMs = PROBE_TIMEOUT_MS } = args;
  const host = hostOf(url);
  /** @type {Record<string, string>} */
  const sent = { Accept: 'application/json, */*', ...headers };
  if (method === 'POST' && body !== undefined) sent['content-type'] = 'text/plain;charset=UTF-8';
  // A ref'd timer, not AbortSignal.timeout's unref'd one, which lets the loop drain and the
  // timeout vanish. The request has to end whatever the transport behind `fetchImpl` does.
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), timeoutMs);
  try {
    /** @type {(error: unknown) => ChainError} */
    const failed = (error) => transportFailure(error, host, timeoutMs, control.signal);
    /** @type {Response} */
    let response;
    try {
      response = /** @type {Response} */ (await fetchImpl(url, {
        method,
        headers: sent,
        body: method === 'POST' ? body : undefined,
        redirect: 'manual',
        signal: control.signal,
      }));
    } catch (error) {
      throw failed(error);
    }
    const status = Number.isInteger(response?.status) ? response.status : Number.NaN;
    if (!Number.isInteger(status)) {
      const message = `network: the seller returned an unreadable response (${host})`;
      throw new ChainError('http-invalid-response', message, { reason: 'http-invalid-response', host });
    }
    const seen = responseHeaders(response.headers);
    const read = await readBody(response, failed);
    const moved = response.redirected === true || (status >= 300 && status < 400);
    return {
      status,
      headers: seen,
      bodyText: read.text,
      truncated: read.truncated,
      redirected: moved,
      location: moved ? pickHeader(seen, 'location') : null,
    };
  } finally {
    clearTimeout(timer);
  }
}
