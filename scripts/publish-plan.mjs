import { copyFileSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { prepareDestination } from './publish-plan-safety.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MANIFEST = join(HERE, 'publish-manifest.json');

/** @returns {{ paths: string[], forbidden: string[], package: { files: string[], forbidden: string[] } }} */
export function loadManifest() {
  return JSON.parse(readFileSync(MANIFEST, 'utf8'));
}

/**
 * Forbidden when below a forbidden directory, matching a suffix, prefix or double-star
 * pattern, or equal to a bare pattern. A bare pattern is root-exact: the forbidden root
 * publish.sh does not blacklist scripts/publish.sh. Shared by publish and check-package.
 *
 * @param {string} rel
 * @param {string[]} forbidden
 * @returns {boolean}
 */
export function isForbidden(rel, forbidden) {
  const segments = rel.split('\\').join('/').split('/').filter(Boolean);
  const base = segments.at(-1) ?? '';
  return forbidden.some((pattern) => {
    if (pattern.endsWith('/')) return segments.includes(pattern.slice(0, -1));
    if (pattern.startsWith('*.')) return base.endsWith(pattern.slice(1));
    if (pattern.endsWith('*')) return base.startsWith(pattern.slice(0, -1));
    if (pattern.startsWith('**/')) return segments.includes(pattern.slice(3));
    return rel === pattern;
  });
}

/**
 * @param {string} root
 * @param {string} dirRel
 * @param {string[]} forbidden
 * @param {string[]} found
 * @returns {void}
 */
function walk(root, dirRel, forbidden, found) {
  for (const entry of readdirSync(join(root, dirRel), { withFileTypes: true })) {
    const rel = dirRel === '' ? entry.name : `${dirRel}/${entry.name}`;
    if (entry.isSymbolicLink()) throw new Error(`refusing symlink: ${rel}`);
    if (isForbidden(rel, forbidden)) throw new Error(`forbidden path in whitelist: ${rel}`);
    if (entry.isDirectory()) walk(root, rel, forbidden, found);
    else if (entry.isFile()) found.push(rel);
  }
}

/**
 * Resolve the whitelist to concrete regular files. Directories mean every file
 * below them; symlinks, forbidden paths and missing entries abort the plan.
 *
 * @param {{ paths: string[], forbidden: string[] }} manifest
 * @param {string} source
 * @returns {string[]}
 */
export function plan(manifest, source) {
  const found = [];
  for (const entry of manifest.paths) {
    const rel = entry.endsWith('/') ? entry.slice(0, -1) : entry;
    if (isForbidden(rel, manifest.forbidden)) throw new Error(`forbidden path in whitelist: ${entry}`);
    let stat;
    try {
      stat = lstatSync(join(source, rel));
    } catch {
      throw new Error(`missing whitelisted path: ${entry}`);
    }
    if (stat.isSymbolicLink()) throw new Error(`refusing symlink: ${entry}`);
    if (!entry.endsWith('/')) {
      if (!stat.isFile()) throw new Error(`expected file: ${entry}`);
      found.push(rel);
      continue;
    }
    if (!stat.isDirectory()) throw new Error(`expected directory: ${entry}`);
    walk(source, rel, manifest.forbidden, found);
  }
  return [...new Set(found)].sort();
}

/**
 * @param {string} source
 * @param {string} target
 * @returns {void}
 */
export function assertSeparate(source, target) {
  const down = relative(source, target);
  if (down === '') throw new Error('source and target are the same directory');
  if (!down.startsWith('..') && !isAbsolute(down)) throw new Error('target is inside source');
  const up = relative(target, source);
  if (!up.startsWith('..') && !isAbsolute(up)) throw new Error('source is inside target');
}

/**
 * @param {string[]} files
 * @param {string} source
 * @param {string} target
 * @returns {void}
 */
export function copyPlan(files, source, target) {
  for (const rel of files) {
    const from = join(source, rel);
    if (lstatSync(from).isSymbolicLink()) throw new Error(`refusing symlink: ${rel}`);
    const to = prepareDestination(target, rel);
    copyFileSync(from, to);
    console.log(`copied: ${rel}`);
  }
}

/** @param {string[]} argv */
function main(argv) {
  let source = dirname(HERE);
  let target = '';
  let confirm = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--source' || arg === '--target') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} requires a value`);
      if (arg === '--source') source = value;
      else target = value;
      index += 1;
    } else if (arg === '--confirm') confirm = true;
    else if (arg === '--help' || arg === '-h') {
      console.log('usage: publish-plan.mjs [--source DIR] [--target DIR] [--confirm]');
      return;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  source = resolve(source);
  target = target === '' ? resolve(source, '..', 'agent-pocket-money') : resolve(target);
  assertSeparate(source, target);
  const files = plan(loadManifest(), source);
  if (!confirm) {
    for (const rel of files) console.log(`would copy: ${rel}`);
    return;
  }
  copyPlan(files, source, target);
}

if (process.argv[1] !== undefined) {
  try {
    const entry = pathToFileURL(realpathSync(process.argv[1])).href;
    if (import.meta.url === entry) main(process.argv.slice(2));
  } catch (error) {
    console.error(`publish-plan: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
