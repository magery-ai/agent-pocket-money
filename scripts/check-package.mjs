#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isForbidden } from './publish-plan.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const ALWAYS_INCLUDED = ['package.json', 'README.md', 'LICENSE'];

/**
 * @param {string[]} actual
 * @param {string[]} expected
 * @returns {boolean}
 */
export function filesMatch(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

/**
 * @param {string} rel
 * @param {string[]} entries
 * @returns {boolean}
 */
function allowedByContract(rel, entries) {
  if (ALWAYS_INCLUDED.includes(rel)) return true;
  return entries.some((entry) =>
    entry.endsWith('/') ? rel.startsWith(entry) : rel === entry,
  );
}

/**
 * @param {string[]} packed
 * @param {string[]} entries
 * @param {string[]} forbidden
 * @returns {string[]}
 */
export function packedProblems(packed, entries, forbidden) {
  const problems = [];
  for (const rel of packed) {
    if (isForbidden(rel, forbidden)) problems.push(`forbidden packed path: ${rel}`);
    else if (!allowedByContract(rel, entries)) problems.push(`unexpected packed path: ${rel}`);
  }
  return problems;
}

/** @returns {void} */
function main() {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'scripts', 'publish-manifest.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const expected = manifest.package.files;
  const problems = [];
  if (!filesMatch(pkg.files, expected)) {
    problems.push(`package.json files[] does not match the contract: ${JSON.stringify(pkg.files)}`);
  }
  const output = execFileSync('npm', ['pack', '--dry-run', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const packed = JSON.parse(output)[0].files.map(
    (/** @type {{ path: string }} */ file) => file.path,
  );
  problems.push(...packedProblems(packed, expected, manifest.package.forbidden));
  if (problems.length > 0) {
    for (const problem of problems) console.error(`check-package: ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(`check-package: ${packed.length} packed files match the contract`);
}

// realpathSync: on macOS a temp dir reached through /var -> /private/var has two URLs
// for one file, and a plain comparison would skip main() and exit 0 having checked nothing.
if (process.argv[1] !== undefined) {
  const entry = pathToFileURL(realpathSync(process.argv[1])).href;
  if (import.meta.url === entry) main();
}
