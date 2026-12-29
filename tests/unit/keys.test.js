import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateSeedHex, keyExists, readKeyFile, writeKeyFile } from '../../src/wallet/keys.mjs';
import { UsageError } from '../../src/shared/errors.mjs';

/** A fresh, isolated key directory; the real home is never used. */
function tempDir() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-key-'));
}

test('generateSeedHex returns 32 random bytes as lowercase hex', () => {
  const first = generateSeedHex();
  const second = generateSeedHex();
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.match(second, /^[0-9a-f]{64}$/);
  assert.notEqual(first, second);
});

test('writes 0600 and round-trips', () => {
  const dir = tempDir();
  const path = join(dir, 'solana.key');
  const hex = generateSeedHex();
  writeKeyFile(path, hex);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readKeyFile(path), hex);
});

test('creates missing parent directories and leaves no temp files', () => {
  const dir = tempDir();
  const path = join(dir, 'keys', 'base.key');
  const hex = generateSeedHex();
  writeKeyFile(path, hex);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(dir, 'keys')), ['base.key']);
});

test('replacing an existing key keeps 0600 and the new value', () => {
  const dir = tempDir();
  const path = join(dir, 'solana.key');
  writeKeyFile(path, generateSeedHex());
  const replacement = generateSeedHex();
  writeKeyFile(path, replacement);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readKeyFile(path), replacement);
  assert.deepEqual(readdirSync(dir), ['solana.key']);
});

test('refuses a key readable by group or others without leaking it', () => {
  const dir = tempDir();
  const path = join(dir, 'base.key');
  const hex = 'ab'.repeat(32);
  writeFileSync(path, hex);
  chmodSync(path, 0o644);
  assert.throws(
    () => readKeyFile(path),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(error.reason, 'usage');
      assert.match(error.message, /chmod 600/);
      assert.equal(error.message.includes(hex), false);
      assert.equal(JSON.stringify(error.detail).includes(hex), false);
      return true;
    },
  );
});

test('keyExists reports presence without reading the key', () => {
  const dir = tempDir();
  const path = join(dir, 'solana.key');
  assert.equal(keyExists(path), false);
  writeKeyFile(path, generateSeedHex());
  assert.equal(keyExists(path), true);
  assert.equal(existsSync(path), true);
});
