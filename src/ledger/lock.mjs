import { closeSync, openSync, rmSync, writeSync } from 'node:fs';
import { LockHeld } from '../shared/errors.mjs';
import { lockPath } from '../shared/paths.mjs';

const FILE_MODE = 0o600;

/**
 * Run `fn` while holding the state-wide writer lock. The lock is one file,
 * `$home/state.lock`, shared by every network: the ledger is a single global
 * journal, so writers must serialize across chains as well as commands.
 *
 * Acquisition is synchronous, before the first `await`, so a caller that
 * starts a second `withLock` immediately is refused rather than raced. The
 * file is created `O_EXCL` and `0600` with only the pid and an ISO timestamp;
 * it is removed in `finally`, only when this call created it. There is no
 * stale-lock recovery by design: a file left by a crash is removed by hand.
 *
 * @template T
 * @param {string} home
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withLock(home, fn) {
  const path = lockPath(home);
  let fd;
  try {
    fd = openSync(path, 'wx', FILE_MODE);
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST') {
      throw new LockHeld(
        'lock-held',
        'The state directory is locked by another process; remove state.lock if no process is running.',
        { path },
      );
    }
    throw error;
  }

  try {
    try {
      writeSync(fd, `${process.pid} ${new Date().toISOString()}\n`);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    rmSync(path, { force: true });
    throw error;
  }

  try {
    return await fn();
  } finally {
    rmSync(path, { force: true });
  }
}
