import {
  closeSync,
  fchmodSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { ledgerPath } from '../shared/paths.mjs';
import { validateRow } from './schema.mjs';

const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

/**
 * Append exactly one fsynced JSON line. The parent directory is created on
 * demand; the ledger is never rewritten or truncated.
 *
 * @param {string} home
 * @param {import('./schema.mjs').Row} row
 * @returns {void}
 */
export function appendRow(home, row) {
  validateRow(row);
  const path = ledgerPath(home);
  mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE });
  const fd = openSync(path, 'a', FILE_MODE);
  try {
    fchmodSync(fd, FILE_MODE);
    const line = Buffer.from(`${JSON.stringify(row)}\n`, 'utf8');
    let offset = 0;
    while (offset < line.length) {
      offset += writeSync(fd, line, offset, line.length - offset);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * Read complete rows in file order. A final line without a trailing newline is
 * a torn append and is ignored; malformed complete lines are inert. The file is
 * never truncated or rewritten.
 *
 * @param {string} home
 * @returns {import('./schema.mjs').Row[]}
 */
export function readRows(home) {
  let text;
  try {
    text = readFileSync(ledgerPath(home), 'utf8');
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return [];
    throw error;
  }
  const lines = text.split('\n');
  if (!text.endsWith('\n')) lines.pop();
  /** @type {import('./schema.mjs').Row[]} */
  const rows = [];
  for (const line of lines) {
    if (line === '') continue;
    try {
      const parsed = JSON.parse(line);
      validateRow(parsed);
      const raw = /** @type {Record<string, unknown>} */ (parsed);
      if (raw.type === 'signed' && raw.cluster === undefined) raw.cluster = 'testnet';
      rows.push(parsed);
    } catch {
      // A corrupt line can never crash or brick a read (§6.2).
    }
  }
  return rows;
}
