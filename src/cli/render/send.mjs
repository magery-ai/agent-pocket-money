import { clusterLabel } from './format.mjs';
import { resultObject } from './error.mjs';

/**
 * @typedef {object} SendView
 * @property {'confirm' | 'allowlist' | 'auto'} mode
 * @property {string} cluster
 * @property {string | null} requestId
 * @property {string | null} hash
 * @property {string | null} outcome
 * @property {string} network
 * @property {string} asset
 * @property {string} [to]
 * @property {string} amount
 * @property {string} [fee]
 * @property {string} [feeAsset]
 * @property {string} [feeEstimate]
 * @property {string} [expiresAt]
 * @property {string} [code]
 * @property {'new' | 'reused' | 'already-approved' | 're-broadcast'} [status]
 * @property {unknown} [error]
 */

/**
 * A request prints the request id, terms, and the human's next command; an
 * already-approved request is a single sentence; a signed or re-broadcast send is
 * the sent block. The branch is the result's shape, not the policy mode, because
 * `allowlist` produces both kinds. Neither reads stdin (§8.1, R18).
 *
 * @param {SendView} result
 * @returns {string}
 */
export function renderSendHuman(result) {
  if (result.hash !== null || result.status === 're-broadcast') return autoBlock(result);
  if (result.status === 'already-approved') {
    return `already approved; run send --request ${result.requestId}\n`;
  }
  return confirmBlock(result);
}

/**
 * The §8.1 result object. In confirm mode `hash` and `outcome` are null and
 * `expiresAt` is present; `requestId` is the branch key. `error` appears only
 * when the action failed after it began.
 *
 * @param {SendView} result
 * @returns {Record<string, unknown>}
 */
export function renderSendJson(result) {
  /** @type {Record<string, unknown>} */
  const object = {
    mode: result.mode,
    cluster: result.cluster,
    requestId: result.requestId ?? null,
    hash: result.hash ?? null,
    outcome: result.outcome ?? null,
    network: result.network,
    asset: result.asset,
    amount: result.amount,
    fee: result.fee ?? result.feeEstimate,
    feeAsset: result.feeAsset,
  };
  if (result.expiresAt !== undefined) object.expiresAt = result.expiresAt;
  if (result.code !== undefined) object.code = result.code;
  return resultObject(object, result.error);
}

/**
 * @param {SendView} result
 * @returns {string}
 */
function confirmBlock(result) {
  const first = (result.status ?? 'new') === 'new'
    ? 'approval required'
    : 'existing request reused';
  return [
    first,
    `cluster: ${result.cluster}`,
    `request: ${result.requestId}`,
    `network: ${result.network} (${clusterLabel(result.cluster, result.network)})`,
    `asset:   ${result.asset}`,
    `to:      ${result.to}`,
    `amount:  ${result.amount}`,
    `fee est: ${result.fee ?? result.feeEstimate} ${result.feeAsset} (not counted against the limit)`,
    `expires: ${result.expiresAt} (15 minutes)`,
    'nothing was signed.',
    '',
    `code:    ${result.code}`,
    'ask the human to reply with that code, then run:',
    `  agent-pocket-money approve ${result.requestId} --code ${result.code}`,
    '',
  ].join('\n');
}

/**
 * @param {SendView} result
 * @returns {string}
 */
function autoBlock(result) {
  return [
    'sent',
    `cluster: ${result.cluster}`,
    `hash:    ${result.hash}`,
    `network: ${result.network} (${clusterLabel(result.cluster, result.network)})`,
    `asset:   ${result.asset}`,
    `amount:  ${result.amount}`,
    `fee:     ${result.fee ?? result.feeEstimate} ${result.feeAsset}`,
    `outcome: ${result.outcome}`,
    '',
  ].join('\n');
}
