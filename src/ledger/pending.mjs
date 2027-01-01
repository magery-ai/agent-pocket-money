import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { isCluster } from '../net/cluster.mjs';
import { UsageError } from '../shared/errors.mjs';
import { isUlid, newCode } from '../shared/id.mjs';
import { pendingDir, pendingPath } from '../shared/paths.mjs';
import { assertPending, pendingFileHash, pendingKind, unusable } from './pending-shape.mjs';
import { writePending } from './pending-write.mjs';

/** @typedef {import('./pending-shape.mjs').Asset} Asset */
/** @typedef {import('./pending-shape.mjs').Cluster} Cluster */
/** @typedef {import('./pending-shape.mjs').PendingFile} PendingFile */
/** @typedef {import('./pending-shape.mjs').PendingIntent} PendingIntent */
/** @typedef {import('./pending-shape.mjs').PendingKind} PendingKind */
/** @typedef {import('./pending-shape.mjs').PendingRequest} PendingRequest */
/** @typedef {import('./pending-shape.mjs').PolicyMode} PolicyMode */
/** @typedef {import('./pending-shape.mjs').X402Request} X402Request */

export { pendingKind };

const TTL_MS = 15 * 60 * 1000;

/**
 * Write one approval request. A `request` makes it an x402 one and adds that endpoint to
 * the file; without it the file is exactly what 0.3.x wrote, so an older binary still
 * reads a send and every existing `intentHash` stays valid.
 *
 * @param {string} home
 * @param {{ id: string, now: Date, intent: PendingIntent, feeEstimate: string,
 *   feeAsset: Asset, policyMode: PolicyMode, request?: X402Request }} input
 * @returns {PendingRequest}
 */
export function createPending(home, { id, now, intent, feeEstimate, feeAsset, policyMode, request }) {
  if (!isUlid(id)) throw new UsageError('usage', `usage: request id "${id}" is not a ULID`, { id });
  if (!isCluster(intent.cluster)) {
    throw new UsageError('usage', 'usage: pending request needs cluster "testnet" or "mainnet"', {
      cluster: /** @type {unknown} */ (intent.cluster),
    });
  }
  /** @type {PendingRequest} */
  const row = {
    v: 1, id, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + TTL_MS).toISOString(),
    cluster: intent.cluster, network: intent.network, asset: intent.asset, to: intent.to,
    amount: intent.amount, feeEstimate, feeAsset, policyMode, code: newCode(),
    intentHash: pendingFileHash(intent, request),
    ...(request === undefined ? {} : {
      kind: request.kind, host: request.host, url: request.url, method: request.method,
    }),
  };
  writePending(home, row); return row;
}

/**
 * Read one request by id. Reading never writes: a file from an older release keeps its
 * bytes, and one that fails the shape throws instead of half-working.
 *
 * @param {string} home @param {string} id @returns {PendingRequest}
 */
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
  if (value.cluster === undefined) value.cluster = 'testnet';
  return /** @type {PendingRequest} */ (value);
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
  writePending(home, row); return row;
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

/**
 * The open request for one intent, within one kind. The hash already separates the kinds,
 * and asking for one says what the caller is about to do with the answer, so a hand-edited
 * file cannot make `send` reuse a pay request or `pay` reuse a send.
 *
 * @param {string} home @param {string} hash @param {Cluster} cluster @param {Date} [now]
 * @param {PendingKind} [kind] @returns {PendingRequest | null}
 */
export function findPendingByIntentHash(home, hash, cluster, now = new Date(), kind = 'send') {
  for (const row of listPending(home)) {
    if (row.intentHash !== hash || row.cluster !== cluster || isExpired(row, now)) continue;
    if (pendingKind(row) === kind) return row;
  }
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

/** @param {PendingRequest} a @param {PendingRequest} b @returns {number} */
function compareIds(a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; }
