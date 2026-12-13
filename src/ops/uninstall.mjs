import { rmdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { SKILL_FILES, skillTarget } from './install.mjs';

/**
 * @typedef {object} UninstallOptions
 * @property {string} agent
 * @property {string} [packageRoot] accepted for symmetry; never read
 * @property {string} [home] user home; defaults to `os.homedir()`
 * @property {Record<string, string | undefined>} [env] defaults to `process.env`
 */
/** @typedef {{ removed: string[] }} UninstallResult */

/**
 * Remove exactly the files `install` writes, in `SKILL_FILES` order, then drop
 * the `references` and skill directories only when they are empty. A file the
 * user added keeps its directory alive and is never touched (§8, §8.1).
 *
 * @param {UninstallOptions} options
 * @returns {UninstallResult}
 */
export function uninstallSkill(options) {
  const target = skillTarget(options);
  /** @type {string[]} */
  const removed = [];
  for (const file of SKILL_FILES) {
    const path = join(target, file);
    try {
      unlinkSync(path);
      removed.push(path);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  removeIfEmpty(join(target, 'references'));
  removeIfEmpty(target);
  return { removed };
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isMissing(error) {
  return error !== null && typeof error === 'object'
    && /** @type {{ code?: unknown }} */ (error).code === 'ENOENT';
}

/**
 * `rmdirSync` refuses a non-empty directory; that is the desired outcome, so
 * `ENOTEMPTY` (and a missing directory) is not an error.
 *
 * @param {string} path
 * @returns {void}
 */
function removeIfEmpty(path) {
  try {
    rmdirSync(path);
  } catch (error) {
    if (error === null || typeof error !== 'object') throw error;
    const code = /** @type {{ code?: unknown }} */ (error).code;
    if (code !== 'ENOTEMPTY' && code !== 'ENOENT') throw error;
  }
}
