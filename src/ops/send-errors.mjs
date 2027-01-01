import { ApprovalUnusable, OpenRows, UnknownOutcome, UsageError } from '../shared/errors.mjs';
import { resultFor } from './send-sign.mjs';

/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */

/** @param {string} id @returns {ApprovalUnusable} */
export function malformedPending(id) {
  return new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} is malformed; request approval again`,
    { id, cause: 'malformed' },
  );
}

/**
 * Run a pending-term normalizer and turn its `UsageError` into exit `12`.
 * Only the pending file's own terms are covered; keys and chain calls keep
 * their own exit codes.
 *
 * @template T
 * @param {string} id
 * @param {() => T} run
 * @returns {T}
 */
export function normalizePending(id, run) {
  try {
    return run();
  } catch (error) {
    if (error instanceof UsageError) throw malformedPending(id);
    throw error;
  }
}

/**
 * A request whose approval belongs to the other command: an x402 request is not a
 * transfer and a transfer is not an endpoint purchase. Running the wrong one would spend
 * the consent, so this names the command that owns the request.
 *
 * @param {string} id
 * @param {'pay' | 'send'} owner
 * @returns {ApprovalUnusable}
 */
export function wrongCommand(id, owner) {
  const run = `agent-pocket-money ${owner} --request ${id}`;
  return new ApprovalUnusable('approval-unusable',
    `approval-unusable: request ${id} is a ${owner} request; run \`${run}\``, { id, cause: 'kind' });
}

/** @param {string} id @returns {ApprovalUnusable} */
export function notApproved(id) {
  return new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} is not approved yet`,
    { id, cause: 'not-approved' },
  );
}

/** @param {string} id @returns {ApprovalUnusable} */
export function modeChanged(id) {
  return new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} was approved for a different policy mode; request again`,
    { id, cause: 'mode-changed' },
  );
}

/** @param {string} id @returns {ApprovalUnusable} */
export function feeJumped(id) {
  return new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} fee estimate jumped above 2x; `
      + 'terms changed, request approval again',
    { id, cause: 'fee-jumped' },
  );
}

/** @param {string} id @returns {ApprovalUnusable} */
export function hashMismatch(id) {
  return new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} terms changed; request approval again`,
    { id, cause: 'hash-mismatch' },
  );
}

/** @param {string} requestCluster @param {string} activeCluster @param {string} id @returns {ApprovalUnusable} */
export function clusterMismatch(requestCluster, activeCluster, id) {
  return new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} belongs to ${requestCluster}, not ${activeCluster}; nothing was signed`,
    { id, cause: 'cluster-mismatch', requestCluster, activeCluster },
  );
}

/** @param {string} id @param {string} network @returns {ApprovalUnusable} */
export function networkMismatch(id, network) {
  return new ApprovalUnusable(
    'approval-unusable',
    `approval-unusable: request ${id} is not on network ${network}`,
    { id, cause: 'network-mismatch' },
  );
}

/** @param {string} network @param {number} limit @returns {OpenRows} */
export function tooManyOpenRows(network, limit) {
  return new OpenRows(
    'open-rows',
    `open-rows: three unresolved payments on ${network}; resolve one before signing`,
    { network, limit },
  );
}

/**
 * @param {SignedRow} row
 * @param {string} id
 * @param {import('../policy/load.mjs').PolicyMode} mode
 * @returns {UnknownOutcome}
 */
export function unknownConsumed(row, id, mode) {
  return new UnknownOutcome(
    'unknown-outcome',
    `unknown: transaction ${row.hash} has already been signed; `
      + `run: agent-pocket-money status ${row.hash}`,
    { hash: row.hash, result: resultFor(row, id, 'unknown', mode) },
  );
}
