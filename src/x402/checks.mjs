import { InternalError } from '../shared/errors.mjs';

/**
 * @typedef {import('./networks.mjs').X402Network} X402Network
 */

/**
 * The part of an adapter an offer rule needs: the address grammar of one network,
 * and nothing else. Naming it here rather than taking a whole `ChainAdapter` keeps
 * a refusal from depending on a live RPC.
 *
 * @typedef {object} AddressGrammar
 * @property {(address: string) => string} normalizeAddress
 */

/**
 * The primitives every offer rule is built from, in one place so the rules
 * themselves read as a list of decisions rather than a wall of type checks.
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * An offer's amount is a decimal string of base units. Exponents, signs, hex,
 * decimals and other types are all refused: this client does not guess what a
 * price is, and `0` is not a price at all.
 *
 * @param {unknown} amount
 * @returns {bigint | 'format' | 'zero'}
 */
export function amountOf(amount) {
  if (typeof amount !== 'string' || !/^[0-9]+$/.test(amount)) return 'format';
  const units = BigInt(amount);
  return units > 0n ? units : 'zero';
}

/**
 * The settlement window APM may sign inside: one second to ten minutes, because a
 * longer window is a longer time with an open reservation.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function usableTimeout(value) {
  return Number.isInteger(value) && /** @type {number} */ (value) >= 1 && /** @type {number} */ (value) <= 600;
}

/**
 * The seller's address, in the form this network writes it: lowercase hex on EVM,
 * canonical base58 on SVM. Wrong length or junk characters are not an address.
 *
 * @param {unknown} text
 * @param {X402Network} row
 * @param {Record<string, AddressGrammar>} adapters
 * @returns {string | null}
 */
export function canonicalize(text, row, adapters) {
  if (typeof text !== 'string' || text === '') return null;
  const adapter = adapters?.[row.network];
  if (!adapter || typeof adapter.normalizeAddress !== 'function') {
    throw new InternalError('internal', 'internal: this network has no address reader');
  }
  try {
    return adapter.normalizeAddress(text);
  } catch {
    return null;
  }
}

/**
 * @param {unknown} memo
 * @returns {boolean}
 */
export function usableMemo(memo) {
  return typeof memo === 'string' && Buffer.byteLength(memo, 'utf8') <= 256;
}
