import { ChainError } from '../shared/errors.mjs';
import { hostOf } from '../shared/url.mjs';
import { readBody } from './body.mjs';
import { pickHeader, responseHeaders } from './headers.mjs';

/**
 * The HTTP seam for `pay` (design: x402 §3, §7). One request shape: no redirects
 * followed, a capped body, a timeout that always ends. Following a redirect is
 * refused rather than done, because a redirect can change the seller and this
 * request carries money.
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
  const signal = AbortSignal.timeout(timeoutMs);
  /** @type {(error: unknown) => ChainError} */
  const failed = (error) => transportFailure(error, host, timeoutMs, signal);
  /** @type {Response} */
  let response;
  try {
    response = /** @type {Response} */ (await fetchImpl(url, {
      method,
      headers: sent,
      body: method === 'POST' ? body : undefined,
      redirect: 'manual',
      signal,
    }));
  } catch (error) {
    throw failed(error);
  }
  const status = Number.isInteger(response?.status) ? response.status : Number.NaN;
  if (!Number.isInteger(status)) {
    throw new ChainError('http-invalid-response', `network: the seller returned an unreadable response (${host})`, {
      reason: 'http-invalid-response',
      host,
    });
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
}

/**
 * @param {unknown} error
 * @param {string} host
 * @param {number} timeoutMs
 * @param {AbortSignal} signal
 * @returns {ChainError}
 */
function transportFailure(error, host, timeoutMs, signal) {
  const name = /** @type {{ name?: string }} */ (error)?.name;
  const aborted = name === 'TimeoutError' || name === 'AbortError' || signal.aborted;
  const reason = aborted ? 'http-timeout' : 'http-transport';
  const message = aborted
    ? `network: the seller did not answer within ${Math.round(timeoutMs / 1000)} s (${host})`
    : `network: the seller could not be reached (${host})`;
  return new ChainError(reason, message, { reason, host });
}
