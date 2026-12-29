#!/usr/bin/env node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_LINES = 150;
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIRECTORIES = ['src', 'bin', 'scripts'];

/**
 * @param {string} directory
 * @returns {string[]}
 */
function filesUnder(directory) {
  /** @type {string[]} */
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...filesUnder(path));
    else if (entry.isFile()) found.push(path);
  }
  return found;
}

/**
 * @param {string} path
 * @returns {number}
 */
function lineCount(path) {
  const text = readFileSync(path, 'utf8');
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

let failed = false;
let checked = 0;
for (const directory of DIRECTORIES) {
  for (const path of filesUnder(join(ROOT, directory))) {
    checked += 1;
    const lines = lineCount(path);
    if (lines > MAX_LINES) {
      console.error(`${relative(ROOT, path)}: ${lines} lines (max ${MAX_LINES})`);
      failed = true;
    }
  }
}

if (failed) process.exit(1);
console.log(`size: ${checked} files within ${MAX_LINES} lines`);
