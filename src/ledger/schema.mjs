import { isCluster } from '../net/cluster.mjs';
import { utcDay } from '../shared/clock.mjs';
import { bad, checkTs, validateRow } from './validate.mjs';

/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {'SOL' | 'ETH' | 'USDC'} Asset */
/** @typedef {'settled' | 'failed' | 'expired' | 'revoked' | 'open'} RowState */
/** @typedef {{ v: 1, id: string, type: 'signed', ts: string, day: string, cluster: Cluster, network: Network, asset: Asset, amount: string, to: string, fee: string, feeAsset: Asset, hash: string, raw: string, approvalId?: string }} SignedRow */
/** @typedef {{ v: 1, id: string, type: 'settled', ts: string, ref: string, hash: string }} SettledRow */
/** @typedef {{ v: 1, id: string, type: 'failed', ts: string, ref: string, error: string }} FailedRow */
/** @typedef {{ v: 1, id: string, type: 'expired', ts: string, ref: string, reason: string }} ExpiredRow */
/** @typedef {{ v: 1, id: string, type: 'revoked', ts: string, ref: string, reason: string }} RevokedRow */
/** @typedef {SettledRow | FailedRow | ExpiredRow | RevokedRow} ResolutionRow */
/** @typedef {SignedRow | ResolutionRow} Row */
/** @typedef {Omit<SignedRow, 'v' | 'type' | 'day'> & { day?: string }} SignedFields */
/** @typedef {Omit<SettledRow, 'v' | 'type'>} SettledFields */
/** @typedef {Omit<FailedRow, 'v' | 'type'>} FailedFields */
/** @typedef {Omit<ExpiredRow, 'v' | 'type'>} ExpiredFields */
/** @typedef {Omit<RevokedRow, 'v' | 'type'>} RevokedFields */

export { validateRow } from './validate.mjs';

/** @param {SignedFields} fields @returns {SignedRow} */
export function signedRow(fields) {
  if (!isCluster(fields.cluster)) throw bad('cluster');
  checkTs(fields.ts, 'ts');
  const day = utcDay(new Date(fields.ts));
  /** @type {SignedRow} */
  const row = {
    v: 1, id: fields.id, type: 'signed', ts: fields.ts, day: fields.day ?? day,
    cluster: fields.cluster, network: fields.network, asset: fields.asset, amount: fields.amount,
    to: fields.to, fee: fields.fee, feeAsset: fields.feeAsset,
    hash: fields.hash, raw: fields.raw,
  };
  if (fields.approvalId !== undefined) row.approvalId = fields.approvalId;
  validateRow(row);
  return row;
}

/** @param {SettledFields} fields @returns {SettledRow} */
export function settledRow(fields) {
  /** @type {SettledRow} */
  const row = { v: 1, id: fields.id, type: 'settled', ts: fields.ts, ref: fields.ref, hash: fields.hash };
  validateRow(row);
  return row;
}

/** @param {FailedFields} fields @returns {FailedRow} */
export function failedRow(fields) {
  /** @type {FailedRow} */
  const row = { v: 1, id: fields.id, type: 'failed', ts: fields.ts, ref: fields.ref, error: fields.error };
  validateRow(row);
  return row;
}

/** @param {ExpiredFields} fields @returns {ExpiredRow} */
export function expiredRow(fields) {
  /** @type {ExpiredRow} */
  const row = { v: 1, id: fields.id, type: 'expired', ts: fields.ts, ref: fields.ref, reason: fields.reason };
  validateRow(row);
  return row;
}

/** @param {RevokedFields} fields @returns {RevokedRow} */
export function revokedRow(fields) {
  /** @type {RevokedRow} */
  const row = { v: 1, id: fields.id, type: 'revoked', ts: fields.ts, ref: fields.ref, reason: fields.reason };
  validateRow(row);
  return row;
}
