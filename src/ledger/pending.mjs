import { closeSync, fchmodSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { ApprovalUnusable, UsageError } from '../shared/errors.mjs';
import { isUlid, newCode } from '../shared/id.mjs';
import { intentHash } from '../shared/json.mjs';
import { pendingDir, pendingPath } from '../shared/paths.mjs';

/** @typedef {'solana' | 'base'} Network @typedef {'SOL' | 'ETH' | 'USDC'} Asset @typedef {'auto' | 'confirm'} PolicyMode */
/** @typedef {{ v: 1, id: string, createdAt: string, expiresAt: string, network: Network, asset: Asset,
 * to: string, amount: string, feeEstimate: string, feeAsset: Asset, policyMode: PolicyMode,
 * intentHash: string, code: string, approvedAt?: string }} PendingRequest */

const TTL_MS = 15 * 60 * 1000;
const FILE_MODE = 0o600; const DIR_MODE = 0o700;
const HASH = /^[0-9a-f]{64}$/; const CODE = /^[0-9A-HJKMNP-TV-Z]{6}$/;
let tempSeq = 0;

/** @param {string} home @param {{ id: string, now: Date, intent: { network: Network, asset: Asset, to: string, amount: string }, feeEstimate: string, feeAsset: Asset, policyMode: PolicyMode }} input @returns {PendingRequest} */
export function createPending(home, { id, now, intent, feeEstimate, feeAsset, policyMode }) {
  if (!isUlid(id)) throw new UsageError('usage', `usage: request id "${id}" is not a ULID`, { id });
  /** @type {PendingRequest} */
  const row = {
    v: 1, id, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + TTL_MS).toISOString(),
    network: intent.network, asset: intent.asset, to: intent.to, amount: intent.amount,
    feeEstimate, feeAsset, policyMode, intentHash: intentHash(intent), code: newCode(),
  };
  write(home, row); return row;
}

/** @param {string} home @param {string} id @returns {PendingRequest} */
export function readPending(home, id) {
  if (!isUlid(id)) throw unusable(String(id), 'id');
  let text;
  try {
    text = readFileSync(pendingPath(home, id), 'utf8');
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') throw unusable(id, 'unknown');
    throw error;
  }
  /** @type {unknown} */ let value;
  try { value = JSON.parse(text); } catch { throw unusable(id, 'json'); }
  assertPending(value, id);
  return value;
}

/** @param {string} home @returns {PendingRequest[]} */
export function listPending(home) {
  /** @type {string[]} */ let names;
  try {
    names = readdirSync(pendingDir(home));
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return [];
    throw error;
  }
  /** @type {PendingRequest[]} */ const rows = [];
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try { rows.push(readPending(home, name.slice(0, -5))); } catch { /* malformed files are inert */ }
  }
  return rows.sort(compareIds);
}

/** @param {string} home @param {string} id @param {Date} now @returns {PendingRequest} */
export function approvePending(home, id, now) {
  const row = openPending(home, id, now);
  row.approvedAt = now.toISOString();
  write(home, row); return row;
}

/** @param {string} home @param {string} id @param {Date} now @returns {PendingRequest} */
export function cancelPending(home, id, now) {
  const row = openPending(home, id, now);
  rmSync(pendingPath(home, id), { force: true }); return row;
}

/** @param {string} home @param {string} id @returns {void} */
export function deletePending(home, id) {
  if (isUlid(id)) rmSync(pendingPath(home, id), { force: true });
}

/** @param {string} home @param {string} hash @param {Date} [now] @returns {PendingRequest | null} */
export function findPendingByIntentHash(home, hash, now = new Date()) {
  for (const row of listPending(home)) if (row.intentHash === hash && !isExpired(row, now)) return row;
  return null;
}

/** @param {string} home @param {Date} now @returns {number} */
export function countOpen(home, now) {
  return listPending(home).filter((row) => !isExpired(row, now)).length;
}

/** @param {PendingRequest} row @param {Date} now @returns {boolean} */
export function isExpired(row, now) {
  return now.getTime() >= Date.parse(row.expiresAt);
}

/** @param {string} home @param {string} id @param {Date} now @returns {PendingRequest} */
export function openPending(home, id, now) {
  const row = readPending(home, id);
  if (isExpired(row, now)) throw unusable(id, 'expired'); return row;
}

/** @param {string} home @param {PendingRequest} row @returns {void} */
function write(home, row) {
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

/** @param {unknown} value @param {string} id @returns {asserts value is PendingRequest} */
function assertPending(value, id) {
  if (!isRecord(value)) throw unusable(id, 'shape');
  if (value.v !== 1 || !isUlid(value.id) || value.id !== id) throw unusable(id, 'id');
  if (!isTime(value.createdAt) || !isTime(value.expiresAt)) throw unusable(id, 'time');
  if (!isNetwork(value.network) || !isAsset(value.asset) || !isAsset(value.feeAsset)) throw unusable(id, 'asset');
  if (!isText(value.to) || !isText(value.amount) || !isText(value.feeEstimate)) throw unusable(id, 'terms');
  if (value.policyMode !== 'auto' && value.policyMode !== 'confirm') throw unusable(id, 'mode');
  if (typeof value.intentHash !== 'string' || !HASH.test(value.intentHash)) throw unusable(id, 'hash');
  if (typeof value.code !== 'string' || !CODE.test(value.code)) throw unusable(id, 'code');
  if (value.approvedAt !== undefined && !isTime(value.approvedAt)) throw unusable(id, 'approvedAt');
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }
/** @param {unknown} value @returns {value is Network} */
function isNetwork(value) { return value === 'solana' || value === 'base'; }
/** @param {unknown} value @returns {value is Asset} */
function isAsset(value) { return value === 'SOL' || value === 'ETH' || value === 'USDC'; }
/** @param {unknown} value @returns {value is string} */
function isText(value) { return typeof value === 'string' && value.length > 0; }
/** @param {unknown} value @returns {value is string} */
function isTime(value) { return typeof value === 'string' && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value; }
/** @param {PendingRequest} a @param {PendingRequest} b @returns {number} */
function compareIds(a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; }
/** @param {string} id @param {string} cause @returns {ApprovalUnusable} */
function unusable(id, cause) {
  return new ApprovalUnusable('approval-unusable', `unusable: approval request "${id}" is unknown, expired, or malformed`, { id, cause });
}
