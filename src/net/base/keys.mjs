import { privateKeyToAccount } from 'viem/accounts';
import { isAddress } from 'viem';
import { UsageError } from '../../shared/errors.mjs';

const KEY_HEX = /^(?:0x)?[0-9a-fA-F]{64}$/;

/**
 * Decode a 32-byte secret without ever echoing it in an error. The wallet
 * stores 64 bare hex characters; a `0x` prefix from `import` is accepted.
 *
 * @param {unknown} text
 * @param {'seed'|'key'} label
 * @returns {string} 64 hex characters, no prefix
 */
export function decodeKeyHex(text, label) {
  if (typeof text !== 'string' || !KEY_HEX.test(text)) {
    throw new UsageError(
      'usage',
      `usage: ${label} must be 64 hexadecimal characters (32 bytes)`,
      { label },
    );
  }
  return text.startsWith('0x') ? text.slice(2) : text;
}

/**
 * Build a viem local account from the stored secret. The key never appears in
 * an error message or detail.
 *
 * @param {unknown} text
 * @param {'seed'|'key'} label
 * @returns {import('viem/accounts').PrivateKeyAccount}
 */
export function accountFromKey(text, label) {
  const hex = decodeKeyHex(text, label);
  try {
    return privateKeyToAccount(`0x${hex}`);
  } catch {
    throw new UsageError('usage', 'usage: the key could not be used to sign', { label });
  }
}

/**
 * Derive the secp256k1 address synchronously; `addressOf` stays sync in the
 * adapter contract. Returns the lowercase canonical form.
 *
 * @param {string} seedHex
 * @returns {string}
 */
export function addressOf(seedHex) {
  return accountFromKey(seedHex, 'seed').address.toLowerCase();
}

/**
 * Canonicalize a Base address to the lowercase `0x` form. Hex addresses are
 * case-insensitive, so any casing is accepted and lowercased; malformed or
 * wrong-length input is a UsageError.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeAddress(text) {
  if (typeof text !== 'string' || !isAddress(text, { strict: false })) {
    throw invalidAddress();
  }
  return text.toLowerCase();
}

/**
 * @returns {UsageError}
 */
function invalidAddress() {
  return new UsageError(
    'usage',
    'usage: address must be a 0x-prefixed 20-byte Ethereum address',
  );
}
