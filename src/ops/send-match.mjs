import { fold } from '../ledger/fold.mjs';
import { isExpired, listPending } from '../ledger/pending.mjs';
import { parseAmount } from '../shared/amount.mjs';
import { TooManyRequests } from '../shared/errors.mjs';

/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('../ledger/pending.mjs').PendingRequest} PendingRequest */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */
/** @typedef {{ cluster: Cluster, network: string, asset: string, to: string, units: bigint, decimals: number }} Target */
/**
 * @typedef {object} ApprovalResult
 * @property {PolicyMode} mode the policy mode the request was created under
 * @property {'new' | 'reused' | 'already-approved' | 're-broadcast'} status
 * @property {string | null} requestId
 * @property {string | null} hash
 * @property {string | null} outcome
 * @property {Cluster} cluster
 * @property {string} network
 * @property {string} asset
 * @property {string} to
 * @property {string} amount
 * @property {string} fee
 * @property {string} feeAsset
 * @property {string} [expiresAt]
 * @property {string} [code]
 */

/** Fixed resource bound, not a policy field (§11.2 step 3b). */
export const REQUEST_CAP = 10;

/**
 * The first open `signed` row with the identical intent, or `null`. Matching is on the
 * normalized terms, with the amount as integer base units, so `1.25` and `1.2500` are one
 * payment (§11.2 Re-broadcast). An `x402` row never matches: it has no transaction to send.
 *
 * @param {Row[]} rows
 * @param {Target} target
 * @param {Date} now
 * @returns {SignedRow | null}
 */
export function findOpenMatch(rows, target, now) {
  const { openRows } = fold(rows, now, target.cluster);
  for (const row of openRows) if (row.type === 'signed' && sameIntent(row, target)) return row;
  return null;
}

/**
 * @param {SignedRow} row
 * @param {Target} target
 * @returns {boolean}
 */
function sameIntent(row, target) {
  if (row.cluster !== target.cluster) return false;
  if (row.network !== target.network || row.asset !== target.asset || row.to !== target.to) {
    return false;
  }
  try {
    return parseAmount(row.amount, target.decimals) === target.units;
  } catch {
    return false;
  }
}

/**
 * A byte-identical re-broadcast of an open row: no new request, no signature,
 * and no expiry because nothing new was created (§11.2).
 *
 * @param {SignedRow} row
 * @param {PolicyMode} [mode]
 * @returns {ApprovalResult}
 */
export function reBroadcastResult(row, mode = 'confirm') {
  return {
    mode,
    status: 're-broadcast',
    requestId: null,
    hash: row.hash,
    outcome: 'unknown',
    cluster: row.cluster,
    network: row.network,
    asset: row.asset,
    to: row.to,
    amount: row.amount,
    fee: row.fee,
    feeAsset: row.feeAsset,
  };
}

/**
 * The terms come from the existing live file, which the intent hash already
 * proved identical to the incoming intent (§11.2 step 3a).
 *
 * The mode comes from the stored request, so an `allowlist` request keeps saying
 * `allowlist` when it is reused or found already approved.
 *
 * @param {PendingRequest} pending
 * @returns {ApprovalResult}
 */
export function pendingResult(pending) {
  return withStatus(pending, pending.approvedAt === undefined ? 'reused' : 'already-approved');
}

/**
 * @param {PendingRequest} pending
 * @returns {ApprovalResult}
 */
export function createdResult(pending) {
  return withStatus(pending, 'new');
}

/**
 * @param {PendingRequest} pending
 * @param {'new' | 'reused' | 'already-approved'} status
 * @returns {ApprovalResult}
 */
function withStatus(pending, status) {
  return {
    mode: pending.policyMode,
    status,
    requestId: pending.id,
    hash: null,
    outcome: null,
    cluster: pending.cluster,
    network: pending.network,
    asset: pending.asset,
    to: pending.to,
    amount: pending.amount,
    fee: pending.feeEstimate,
    feeAsset: pending.feeAsset,
    expiresAt: pending.expiresAt,
    code: pending.code,
  };
}

/**
 * @param {string} home
 * @param {Date} now
 * @returns {TooManyRequests}
 */
export function tooManyRequests(home, now) {
  const ids = listPending(home).filter((row) => !isExpired(row, now)).map((row) => row.id);
  return new TooManyRequests(
    'too-many-requests',
    `too-many-requests: ${ids.length} approval requests are open (limit ${REQUEST_CAP}); `
      + `cancel one or wait for expiry: ${ids.join(', ')}`,
    { ids },
  );
}
