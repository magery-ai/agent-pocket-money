import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative } from 'node:path';

/**
 * @param {string} path
 * @returns {import('node:fs').Stats | null}
 */
function lstatOrNull(path) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/**
 * Create the destination's parent directories only after proving that no
 * existing component below the target is a symlink, then verify the real
 * parent still lives inside the real target and the destination itself is not
 * a symlink. Refusals name only the planned relative path, never file contents.
 *
 * @param {string} target
 * @param {string} rel
 * @returns {string} absolute destination path
 */
export function prepareDestination(target, rel) {
  const to = join(target, rel);
  const inside = relative(target, to);
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) {
    throw new Error(`refusing path outside target: ${rel}`);
  }
  let current = target;
  for (const part of dirname(inside).split('/').filter((item) => item !== '' && item !== '.')) {
    current = join(current, part);
    const stat = lstatOrNull(current);
    if (stat === null) continue;
    if (stat.isSymbolicLink()) throw new Error(`refusing symlink destination: ${rel}`);
    if (!stat.isDirectory()) throw new Error(`refusing non-directory destination: ${rel}`);
  }
  mkdirSync(dirname(to), { recursive: true });
  const realParent = relative(realpathSync(target), realpathSync(dirname(to)));
  if (realParent.startsWith('..') || isAbsolute(realParent)) {
    throw new Error(`refusing path outside target: ${rel}`);
  }
  if (lstatOrNull(to)?.isSymbolicLink()) throw new Error(`refusing symlink destination: ${rel}`);
  return to;
}
