/** @typedef {import('../cli/render/pay.mjs').PayView} PayView */
/** @typedef {import('../ledger/pending.mjs').PendingRequest} PendingRequest */
/** @typedef {import('../ledger/schema.mjs').X402Row} X402Row */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */
/** @typedef {import('./pay-quote.mjs').PayQuote} PayQuote */

/**
 * The view of a payment whose terms are already in the ledger. `hash`, `outcome` and the
 * seller's answer have not happened yet, so they are null: the row is the record of what the
 * wallet signed, and this is that row in the shape §8 prints.
 *
 * @param {X402Row} row @param {PolicyMode} mode @param {string | null} requestId
 * @returns {PayView}
 */
export function viewOf(row, mode, requestId) {
  return {
    mode,
    cluster: row.cluster,
    network: row.network,
    asset: row.asset,
    to: row.to,
    amount: row.amount,
    host: row.host,
    url: row.url,
    requestId,
    hash: null,
    outcome: null,
    validBefore: row.validBefore,
    httpStatus: null,
    body: null,
    truncated: false,
    status: 'paid',
  };
}

/**
 * The same row once the seller has answered. Only the three fields the ledger learned after the
 * signature are filled in; the body is the seller's, capped and marked.
 *
 * @param {PayView} view @param {number} httpStatus @param {string} body @param {boolean} truncated
 * @returns {PayView}
 */
export function answered(view, httpStatus, body, truncated) {
  return { ...view, httpStatus, body, truncated };
}

/**
 * The view of a request nobody has approved yet: the quoted terms, plus the code and the
 * expiry a human needs. Nothing is paid, so there is no body to print and no window to hold.
 *
 * @param {PendingRequest} pending @param {PayQuote} quote @param {Cluster} cluster
 * @param {'new' | 'reused'} status
 * @returns {PayView}
 */
export function requestView(pending, quote, cluster, status) {
  return {
    mode: pending.policyMode,
    cluster,
    network: quote.candidate.row.network,
    asset: quote.usdc.symbol,
    to: quote.candidate.payTo,
    amount: quote.amount,
    host: quote.target.host,
    url: quote.target.url,
    requestId: pending.id,
    hash: null,
    outcome: null,
    validBefore: null,
    httpStatus: null,
    body: null,
    truncated: false,
    status,
    method: quote.target.method,
    fee: pending.feeEstimate,
    feeAsset: pending.feeAsset,
    expiresAt: pending.expiresAt,
    code: pending.code,
  };
}
