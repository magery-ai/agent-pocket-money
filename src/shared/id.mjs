import { randomBytes } from 'node:crypto';

/** Crockford base32: digits then A-Z without I, L, O and U. */
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A whole ULID: 26 Crockford characters, uppercase only. */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** ULIDs carry 48 timestamp bits and 80 random bits. */
const RANDOM_BYTES = 10;
const TIME_SHIFT = 80n;
const LAST_INDEX = 25;

/**
 * True exactly when `value` is a 26-character Crockford base32 ULID. Shared by
 * the ledger row validator and the pending-request path guard (§6.3).
 *
 * @param {unknown} value
 * @returns {value is string}
 */
export function isUlid(value) {
  return typeof value === 'string' && ULID.test(value);
}

/**
 * A six-character Crockford base32 code for chat approval. Short enough to
 * repeat by hand; it is a consent token, not a secret (design §11.2).
 *
 * @returns {string}
 */
export function newCode() {
  const bytes = randomBytes(6);
  let code = '';
  for (const byte of bytes) code += CROCKFORD[byte & 31];
  return code;
}

/**
 * Generate a ULID from an injected clock: 48-bit millisecond timestamp plus
 * 80 random bits, rendered as 26 Crockford base32 characters.
 *
 * The timestamp sits in the high bits, so sorting ULIDs as strings sorts them
 * by creation time; the top two of the 130 encoded bits stay zero (§6.3).
 *
 * @param {Date} now
 * @returns {string}
 */
export function newUlid(now) {
  const time = BigInt(now.getTime());
  const entropy = BigInt(`0x${randomBytes(RANDOM_BYTES).toString('hex')}`);
  const value = (time << TIME_SHIFT) | entropy;

  let ulid = '';
  for (let index = LAST_INDEX; index >= 0; index -= 1) {
    const shift = BigInt(index * 5);
    ulid += CROCKFORD[Number((value >> shift) & 31n)];
  }
  return ulid;
}
