import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { UsageError } from '../shared/errors.mjs';

const KEY_BYTES = 32;
const KEY_PATTERN = /^[0-9a-f]{64}$/;
const GROUP_OR_OTHER = 0o077;
const KEY_MODE = 0o600;
const DIR_MODE = 0o700;

/**
 * A fresh private key: 32 random bytes as 64 lowercase hex characters.
 *
 * The same bytes are a valid Ed25519 seed and a valid secp256k1 scalar (§4.1).
 *
 * @returns {string}
 */
export function generateSeedHex() {
  return randomBytes(KEY_BYTES).toString('hex');
}

/**
 * Write a key atomically: a same-directory temp file at `0600`, fsynced and
 * renamed over the destination so no reader ever sees a partial key.
 *
 * @param {string} path destination key file
 * @param {string} hex 64 lowercase hex characters
 * @returns {void}
 */
export function writeKeyFile(path, hex) {
  if (typeof hex !== 'string' || !KEY_PATTERN.test(hex)) {
    throw new UsageError(
      'usage',
      'usage: key material must be 64 lowercase hex characters',
    );
  }
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: DIR_MODE });
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    const fd = openSync(temporary, 'wx', KEY_MODE);
    try {
      writeSync(fd, hex);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    removeQuietly(temporary);
    throw error;
  }
}

/**
 * Read a key file, refusing one that group or others can read. The error
 * names the path and the fix but never the key material.
 *
 * @param {string} path
 * @returns {string} the stored hex
 */
export function readKeyFile(path) {
  const { mode } = statSync(path);
  if ((mode & GROUP_OR_OTHER) !== 0) {
    throw new UsageError(
      'usage',
      `usage: key file ${path} is readable by group or others; run: chmod 600 ${path}`,
      { path },
    );
  }
  return readFileSync(path, 'utf8');
}

/**
 * @param {string} path
 * @returns {boolean}
 */
export function keyExists(path) {
  return existsSync(path);
}

/**
 * Remove a leftover temp file, ignoring a missing one.
 *
 * @param {string} path
 * @returns {void}
 */
function removeQuietly(path) {
  try {
    unlinkSync(path);
  } catch {
    // Best effort: the original write error is the one that matters.
  }
}
