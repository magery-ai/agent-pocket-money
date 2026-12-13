/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {'settled' | 'failed' | 'unknown'} Outcome */
/**
 * @typedef {object} SendResult
 * @property {'confirm' | 'auto'} mode
 * @property {string | null} requestId
 * @property {string} hash
 * @property {Outcome} outcome
 * @property {string} network
 * @property {string} asset
 * @property {string} amount
 * @property {string} fee
 * @property {string} feeAsset
 */

/**
 * The §8.1 result object: no raw bytes, no key material.
 *
 * @param {SignedRow} row
 * @param {string | null} requestId
 * @param {Outcome} outcome
 * @param {'confirm' | 'auto'} [mode]
 * @returns {SendResult}
 */
export function resultFor(row, requestId, outcome, mode = 'confirm') {
  return {
    mode,
    requestId,
    hash: row.hash,
    outcome,
    network: row.network,
    asset: row.asset,
    amount: row.amount,
    fee: row.fee,
    feeAsset: row.feeAsset,
  };
}
