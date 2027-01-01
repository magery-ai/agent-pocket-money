/** A body longer than this is truncated, not stored. */
export const BODY_MAX_BYTES = 1024 * 1024;

/**
 * @typedef {(error: unknown) => Error} Failure
 */

/**
 * The response body, read to at most `BODY_MAX_BYTES` (design: x402 §8). The cap
 * is a resource bound like the request cap: a seller that streams a gigabyte gets
 * one mebibyte of it, and `truncated` says so.
 *
 * @param {import('./http.mjs').SellerResponse} response
 * @param {Failure} onFailure what a broken stream means to the caller
 * @returns {Promise<{ text: string, truncated: boolean }>}
 */
export async function readBody(response, onFailure) {
  const stream = /** @type {unknown} */ (response?.body);
  if (isChunked(stream)) return capChunks(stream, onFailure);
  if (typeof response?.text !== 'function') return { text: '', truncated: false };
  let text = '';
  try {
    text = await response.text();
  } catch (error) {
    throw onFailure(error);
  }
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= BODY_MAX_BYTES) return { text, truncated: false };
  return { text: decode(bytes.subarray(0, BODY_MAX_BYTES)), truncated: true };
}

/**
 * @param {unknown} value
 * @returns {value is AsyncIterable<Uint8Array>}
 */
function isChunked(value) {
  return value !== null && typeof value === 'object' && Symbol.asyncIterator in /** @type {object} */ (value);
}

/**
 * @param {AsyncIterable<Uint8Array>} stream
 * @param {Failure} onFailure
 * @returns {Promise<{ text: string, truncated: boolean }>}
 */
async function capChunks(stream, onFailure) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  let truncated = false;
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.from(chunk);
      const room = BODY_MAX_BYTES - size;
      if (bytes.length <= room) {
        chunks.push(bytes);
        size += bytes.length;
        continue;
      }
      if (room > 0) chunks.push(bytes.subarray(0, room));
      truncated = true;
      break;
    }
  } catch (error) {
    throw onFailure(error);
  }
  if (truncated) abandon(stream);
  return { text: decode(Buffer.concat(chunks)), truncated };
}

/**
 * Stop reading. What the seller makes of an abandoned stream is its own business.
 *
 * @param {unknown} stream
 */
function abandon(stream) {
  const cancelable = /** @type {{ cancel?: () => unknown }} */ (stream);
  if (typeof cancelable.cancel !== 'function') return;
  try {
    void Promise.resolve(cancelable.cancel()).catch(() => undefined);
  } catch {
    // Nothing to do: the bytes we wanted are already in hand.
  }
}

/**
 * A slice may end inside a character; the replacement character is the honest
 * answer for a body that was cut.
 *
 * @param {Buffer} bytes
 * @returns {string}
 */
function decode(bytes) {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}
