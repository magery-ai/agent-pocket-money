import { createPrivateKey, createPublicKey } from 'node:crypto';
import { getBase58Decoder, getBase58Encoder } from '@solana/kit';
import { InternalError, UsageError } from '../../shared/errors.mjs';

const HEX_32_BYTES = /^[0-9a-fA-F]{64}$/;
const ADDRESS_BYTES = 32;

/** DER PKCS#8 prefix that wraps a raw 32-byte ed25519 seed. */
const PKCS8_ED25519_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

/**
 * Decode a 64-hex-character secret without ever echoing it in an error.
 *
 * @param {unknown} text
 * @param {'seed'|'key'} label
 * @returns {Buffer}
 */
export function decodeKeyHex(text, label) {
  if (typeof text !== 'string' || !HEX_32_BYTES.test(text)) {
    throw new UsageError(
      'usage',
      `usage: ${label} must be 64 hexadecimal characters (32 bytes)`,
      { label },
    );
  }
  return Buffer.from(text, 'hex');
}

/**
 * Derive the ed25519 public key from a seed synchronously. The adapter
 * contract keeps `addressOf` synchronous; @solana/kit only signs async.
 *
 * @param {string} seedHex
 * @returns {string}
 */
export function addressOf(seedHex) {
  return getBase58Decoder().decode(derivePublicKey(decodeKeyHex(seedHex, 'seed')));
}

/**
 * @param {Buffer} seed
 * @returns {Uint8Array}
 */
function derivePublicKey(seed) {
  const der = Buffer.concat([PKCS8_ED25519_PREFIX, seed]);
  const privateKey = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const publicKey = createPublicKey(privateKey);
  const jwk = /** @type {{ x?: string }} */ (publicKey.export({ format: 'jwk' }));
  if (typeof jwk.x !== 'string') {
    throw new InternalError('internal', 'internal: the ed25519 public key could not be exported');
  }
  return Buffer.from(jwk.x, 'base64url');
}

/**
 * Canonicalize a Solana address by decoding and re-encoding its 32 bytes.
 * Base58 is case-sensitive; malformed or wrong-length input is a UsageError.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function normalizeAddress(text) {
  if (typeof text !== 'string' || text === '') throw invalidAddress();
  let bytes;
  try {
    bytes = getBase58Encoder().encode(text);
  } catch {
    throw invalidAddress();
  }
  if (bytes.length !== ADDRESS_BYTES) throw invalidAddress();
  return getBase58Decoder().decode(bytes);
}

/**
 * @returns {UsageError}
 */
function invalidAddress() {
  return new UsageError(
    'usage',
    'usage: address must be a 32-byte base58 Solana address',
  );
}
