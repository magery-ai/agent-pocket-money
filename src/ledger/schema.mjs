import { parseAmount } from '../shared/amount.mjs';
import { utcDay } from '../shared/clock.mjs';
import { InternalError } from '../shared/errors.mjs';

/** @typedef {'solana' | 'base'} Network */
/** @typedef {'SOL' | 'ETH' | 'USDC'} Asset */
/** @typedef {'settled' | 'failed' | 'expired' | 'open'} RowState */
/** @typedef {{ v: 1, id: string, type: 'signed', ts: string, day: string, network: Network, asset: Asset, amount: string, to: string, fee: string, feeAsset: Asset, hash: string, raw: string, approvalId?: string }} SignedRow */
/** @typedef {{ v: 1, id: string, type: 'settled', ts: string, ref: string, hash: string }} SettledRow */
/** @typedef {{ v: 1, id: string, type: 'failed', ts: string, ref: string, error: string }} FailedRow */
/** @typedef {{ v: 1, id: string, type: 'expired', ts: string, ref: string, reason: string }} ExpiredRow */
/** @typedef {SettledRow | FailedRow | ExpiredRow} ResolutionRow */
/** @typedef {SignedRow | ResolutionRow} Row */
/** @typedef {Omit<SignedRow, 'v' | 'type' | 'day'> & { day?: string }} SignedFields */
/** @typedef {Omit<SettledRow, 'v' | 'type'>} SettledFields */
/** @typedef {Omit<FailedRow, 'v' | 'type'>} FailedFields */
/** @typedef {Omit<ExpiredRow, 'v' | 'type'>} ExpiredFields */

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** @type {Record<Network, Asset[]>} */
const ASSETS = { solana: ['SOL', 'USDC'], base: ['ETH', 'USDC'] };
/** @type {Record<Asset, number>} */
const DECIMALS = { SOL: 9, ETH: 18, USDC: 6 };

/**
 * Validate one ledger row; rows come from this process, so a failure is a bug.
 * @param {unknown} row
 * @returns {asserts row is Row}
 */
export function validateRow(row) {
  if (!isRecord(row)) throw bad('row');
  if (row.v !== 1) throw bad('v');
  checkId(row.id, 'id');
  checkTs(row.ts, 'ts');
  if (row.type === 'signed') validateSigned(row);
  else if (row.type === 'settled' || row.type === 'failed' || row.type === 'expired') {
    validateResolution(row);
  } else throw bad('type');
}

/** @param {Record<string, unknown>} row */
function validateSigned(row) {
  const network = readNetwork(row.network);
  const asset = readAsset(row.asset);
  if (!ASSETS[network].includes(asset)) throw bad('asset');
  if (row.day !== utcDay(new Date(/** @type {string} */ (row.ts)))) throw bad('day');
  checkText(row.to, 'to');
  checkText(row.hash, 'hash');
  checkText(row.raw, 'raw');
  checkMoney(row.amount, DECIMALS[asset], 'amount');
  const feeAsset = readAsset(row.feeAsset);
  checkMoney(row.fee, DECIMALS[feeAsset], 'fee');
  if (row.approvalId !== undefined) checkId(row.approvalId, 'approvalId');
}

/** @param {Record<string, unknown>} row */
function validateResolution(row) {
  checkId(row.ref, 'ref');
  if (row.type === 'settled') checkText(row.hash, 'hash');
  else if (row.type === 'failed') checkText(row.error, 'error');
  else checkText(row.reason, 'reason');
}

/** @param {SignedFields} fields @returns {SignedRow} */
export function signedRow(fields) {
  checkTs(fields.ts, 'ts');
  const day = utcDay(new Date(fields.ts));
  if (fields.day !== undefined && fields.day !== day) throw bad('day');
  /** @type {SignedRow} */
  const row = {
    v: 1, id: fields.id, type: 'signed', ts: fields.ts, day,
    network: fields.network, asset: fields.asset, amount: fields.amount,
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

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @param {string} field */
function checkId(value, field) {
  if (typeof value !== 'string' || !ULID.test(value)) throw bad(field);
}

/** @param {unknown} value @param {string} field */
function checkTs(value, field) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value)) || new Date(value).toISOString() !== value) throw bad(field);
}

/** @param {unknown} value @param {string} field */
function checkText(value, field) {
  if (typeof value !== 'string' || value.length === 0) throw bad(field);
}

/** @param {unknown} value @param {number} decimals @param {string} field */
function checkMoney(value, decimals, field) {
  if (typeof value !== 'string') throw bad(field);
  try {
    parseAmount(value, decimals);
  } catch {
    throw bad(field);
  }
}

/** @param {unknown} value @returns {Network} */
function readNetwork(value) {
  if (value === 'solana' || value === 'base') return value;
  throw bad('network');
}

/** @param {unknown} value @returns {Asset} */
function readAsset(value) {
  if (value === 'SOL' || value === 'ETH' || value === 'USDC') return value;
  throw bad('asset');
}

/** @param {string} field @returns {InternalError} */
function bad(field) {
  return new InternalError('internal', `error: ledger row field "${field}" is invalid`, { field });
}
