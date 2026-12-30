import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { UsageError } from '../shared/errors.mjs';
import { keysDir } from '../shared/paths.mjs';

/** Filesystem faults that mean the `--out` path is unusable, not this tool. */
const PATH_CODES = new Set(['ENOTDIR', 'EACCES', 'EPERM', 'EROFS']);

/**
 * Every check on the destination, run before a key is read (§3): the resolved path
 * must not be the state home or anything inside it, nor inside the wallet's keys
 * directory even when that directory is a symlink pointing somewhere else, and the
 * path must not exist at all — file, directory, socket, live link or dangling link —
 * so `export` overwrites nothing and follows nothing. Both sides are resolved through
 * every symlink that already exists, which is what makes `..` tricks and linked
 * parents visible to a string comparison. Returns the absolute destination to write.
 *
 * @param {string} home
 * @param {string} out
 * @returns {string}
 */
export function checkDestination(home, out) {
  const target = resolve(out);
  const written = realPrefix(target);
  for (const wallet of walletRoots(home)) {
    if (written === wallet.path || written.startsWith(`${wallet.path}${sep}`)) {
      throw insideError(target, wallet);
    }
  }
  assertFresh(target);
  return target;
}

/**
 * A filesystem fault while writing the copy, as a usage error naming the path. A
 * parent that is not a directory, a permission problem or a read-only volume is an
 * unusable `--out`, not a bug; anything else keeps its own error.
 *
 * @param {unknown} error
 * @param {string} target
 * @returns {unknown}
 */
export function destinationError(error, target) {
  const code = /** @type {NodeJS.ErrnoException} */ (error).code;
  if (typeof code !== 'string' || !PATH_CODES.has(code)) return error;
  return new UsageError(
    'usage',
    `usage: --out ${target} cannot be written (${code}); pick a path in a directory you can write`,
    { path: target, code },
  );
}

/**
 * The directories a key copy must not land in, in resolved form: the state home and
 * the keys directory. Both are listed because a wallet whose `keys` entry is a symlink
 * has key material outside the home, and exporting there would replace a live key
 * instead of backing one up.
 *
 * @param {string} home
 * @returns {{ path: string, label: string }[]}
 */
function walletRoots(home) {
  const roots = [{ path: realPrefix(resolve(home)), label: 'the wallet directory' }];
  const keys = realPrefix(resolve(keysDir(home)));
  if (keys !== roots[0].path && existsSync(resolve(keysDir(home)))) {
    roots.push({ path: keys, label: 'the wallet keys directory' });
  }
  return roots;
}

/**
 * @param {string} target
 * @param {{ path: string, label: string }} wallet
 * @returns {UsageError}
 */
function insideError(target, wallet) {
  return new UsageError(
    'usage',
    `usage: --out ${target} is inside ${wallet.label} ${wallet.path}; `
      + 'export to a path outside the wallet directory',
    { path: target },
  );
}

/**
 * @param {string} target
 * @returns {void}
 */
function assertFresh(target) {
  /** @type {import('node:fs').Stats | undefined} */
  let info;
  try {
    info = lstatSync(target, { throwIfNoEntry: false });
  } catch (error) {
    throw destinationError(error, target);
  }
  if (info === undefined) return;
  throw new UsageError(
    'usage',
    `usage: --out ${target} exists; export refuses to overwrite; pick a path that does not exist`,
    { path: target },
  );
}

/**
 * `realpath` the deepest existing ancestor of a path and re-join the rest: the
 * destination itself does not exist yet, so it has no inode to resolve.
 *
 * @param {string} path
 * @returns {string}
 */
function realPrefix(path) {
  /** @type {string[]} */
  const missing = [];
  let cursor = path;
  while (!existsSync(cursor)) {
    missing.unshift(basename(cursor));
    cursor = dirname(cursor);
  }
  return join(realpathSync(cursor), ...missing);
}
