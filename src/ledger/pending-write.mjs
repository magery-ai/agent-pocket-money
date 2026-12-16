import {
  closeSync, fchmodSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync,
} from 'node:fs';
import { pendingDir, pendingPath } from '../shared/paths.mjs';

/** @typedef {import('./pending.mjs').PendingRequest} PendingRequest */

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;
let tempSeq = 0;

/**
 * Atomically replace one pending file: temp file in the same directory, mode
 * `0600`, fsynced, then renamed over the target. A crash never leaves a torn
 * request.
 *
 * @param {string} home
 * @param {PendingRequest} row
 * @returns {void}
 */
export function writePending(home, row) {
  mkdirSync(pendingDir(home), { recursive: true, mode: DIR_MODE });
  const target = pendingPath(home, row.id);
  const temp = `${target}.${process.pid}.${tempSeq++}.tmp`;
  let fd;
  try {
    fd = openSync(temp, 'wx', FILE_MODE);
    fchmodSync(fd, FILE_MODE);
    writeSync(fd, `${JSON.stringify(row)}\n`);
    fsyncSync(fd);
    closeSync(fd); fd = undefined;
    renameSync(temp, target);
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    rmSync(temp, { force: true });
    throw error;
  }
}
