/**
 * The x402 v2 header codec (design: x402 §3). Three names, and only these:
 * the challenge arrives in `PAYMENT-REQUIRED`, the payment leaves in
 * `PAYMENT-SIGNATURE`, the settlement returns in `PAYMENT-RESPONSE`. The v1
 * names are never read and never written, and a value is compact JSON in
 * standard base64 — padding optional, `+` and `/` required.
 */

/** The seller's offer, on a `402 Payment Required`. */
export const PAYMENT_REQUIRED = 'PAYMENT-REQUIRED';

/** The buyer's signed payment, on the retried request. */
export const PAYMENT_SIGNATURE = 'PAYMENT-SIGNATURE';

/** The seller's settlement answer, on the paid response. */
export const PAYMENT_RESPONSE = 'PAYMENT-RESPONSE';

/** Nothing larger than this is decoded: a header is an offer, not a download. */
export const HEADER_MAX_BYTES = 64 * 1024;

const STANDARD_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Compact JSON, standard base64, no newlines.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function encodeHeader(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

/**
 * Decode a header value to a JSON object, or null for anything that is not one:
 * wrong alphabet, too large, not UTF-8 JSON, or a JSON value that is not an
 * object. Never throws, because a seller's junk is not our error.
 *
 * @param {unknown} text
 * @returns {Record<string, unknown> | null}
 */
export function decodeHeader(text) {
  if (typeof text !== 'string' || text === '') return null;
  if (text.length > HEADER_MAX_BYTES) return null;
  if (!STANDARD_BASE64.test(text)) return null;
  /** @type {unknown} */
  let parsed;
  try {
    const bytes = Buffer.from(text, 'base64');
    if (bytes.length > HEADER_MAX_BYTES) return null;
    const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return /** @type {Record<string, unknown>} */ (parsed);
}

/**
 * Find a header by name, case-insensitively, over a plain object, a `Map`, a
 * `Headers` instance or an array of pairs. The first match wins, and a value
 * that is not text does not count.
 *
 * @param {unknown} headers
 * @param {string} name
 * @returns {string | null}
 */
export function pickHeader(headers, name) {
  if (headers === null || typeof headers !== 'object') return null;
  const wanted = name.toLowerCase();
  /** @type {Iterable<unknown>} */
  const entries = Symbol.iterator in headers
    ? /** @type {Iterable<unknown>} */ (headers)
    : Object.entries(/** @type {Record<string, unknown>} */ (headers));
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [key, value] = /** @type {[unknown, unknown]} */ (entry);
    if (typeof key === 'string' && key.toLowerCase() === wanted && typeof value === 'string') {
      return value;
    }
  }
  return null;
}

/**
 * A response's headers, as something `pickHeader` can search case-insensitively.
 * A real `Headers` object already is one; a test double may be a plain object or
 * a list of pairs.
 *
 * @param {unknown} value
 * @returns {Headers}
 */
export function responseHeaders(value) {
  if (value instanceof Headers) return value;
  try {
    return new Headers(/** @type {HeadersInit} */ (value ?? undefined));
  } catch {
    return new Headers();
  }
}
