import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withLock } from '../../src/ledger/lock.mjs';
import { LockHeld } from '../../src/shared/errors.mjs';
import { lockPath } from '../../src/shared/paths.mjs';

/** A fresh, isolated home per test; the real home is never used. */
function tempHome() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-lock-'));
}

test('a second writer exits 10, even across networks', async () => {
  const home = tempHome();
  /** @type {() => void} */
  let release = () => {};
  const held = withLock(home, () => new Promise((r) => { release = () => r(undefined); }));
  await new Promise((r) => setImmediate(r));
  await assert.rejects(withLock(home, async () => {}), (e) => e instanceof LockHeld);
  release();
  await held;
  await withLock(home, async () => {}); // gone after release
});

test('the lock is gone after the body throws, and a later writer succeeds', async () => {
  const home = tempHome();
  await assert.rejects(
    withLock(home, async () => {
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.equal(existsSync(lockPath(home)), false);

  let ran = false;
  await withLock(home, async () => {
    ran = true;
  });
  assert.equal(ran, true);
  assert.equal(existsSync(lockPath(home)), false);
});

test('a synchronous throw still releases the lock', async () => {
  const home = tempHome();
  await assert.rejects(
    withLock(home, () => {
      throw new Error('sync boom');
    }),
    /sync boom/,
  );
  assert.equal(existsSync(lockPath(home)), false);
});

test('the lock file is private and records only the pid and a timestamp', async () => {
  const home = tempHome();
  /** @type {number} */
  let mode = 0;
  /** @type {string} */
  let content = '';
  await withLock(home, async () => {
    const path = lockPath(home);
    mode = statSync(path).mode & 0o777;
    content = readFileSync(path, 'utf8');
  });
  assert.equal(mode, 0o600);
  assert.match(
    content,
    new RegExp(`^${process.pid} \\d{4}-\\d{2}-\\d{2}T[\\d:.]+Z\\n$`),
  );
});

test('an existing foreign lock is reported and never removed', async () => {
  const home = tempHome();
  const path = lockPath(home);
  writeFileSync(path, '99999 2026-12-12T00:00:00.000Z\n');
  await assert.rejects(
    withLock(home, async () => {}),
    (e) => e instanceof LockHeld && e.reason === 'lock-held',
  );
  assert.equal(existsSync(path), true);
});
