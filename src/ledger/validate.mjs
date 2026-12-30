import { isCluster } from '../net/cluster.mjs';
import { parseAmount } from '../shared/amount.mjs';
import { utcDay } from '../shared/clock.mjs';
import { InternalError } from '../shared/errors.mjs';

/** @typedef {import('./schema.mjs').Network} Network */
/** @typedef {import('./schema.mjs').Asset} Asset */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('./schema.mjs').Row} Row */

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** @type {Record<Network, Asset[]>} */
export const ASSETS = { solana: ['SOL', 'USDC'], base: ['ETH', 'USDC'] };
/** @type {Record<Asset, number>} */
export const DECIMALS = { SOL: 9, ETH: 18, USDC: 6 };

/**
 * Validate one ledger row; rows come from this process, so a failure is a bug.
 * A legacy signed row without `cluster` is accepted and read as testnet.
 *
 * @param {unknown} row
 * @returns {asserts row is Row}
 */
export function validateRow(row) {
  if (!isRecord(row)) throw bad('row');
  if (row.v !== 1) throw bad('v');
  checkId(row.id, 'id');
  checkTs(row.ts, 'ts');
  if (row.type === 'signed') validateSigned(row);
  else if (row.type === 'settled' || row.type === 'failed' || row.type === 'expired'
    || row.type === 'revoked') {
    validateResolution(row);
  } else throw bad('type');
}

/** @param {Record<string, unknown>} row */
function validateSigned(row) {
  readCluster(row.cluster);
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

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @param {string} field */
function checkId(value, field) {
  if (typeof value !== 'string' || !ULID.test(value)) throw bad(field);
}

/** @param {unknown} value @param {string} field */
export function checkTs(value, field) {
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

/**
 * A missing cluster on a legacy signed row reads as testnet; any present
 * non-cluster value is a bug.
 *
 * @param {unknown} value
 * @returns {Cluster}
 */
export function readCluster(value) {
  if (value === undefined) return 'testnet';
  if (isCluster(value)) return value;
  throw bad('cluster');
}

/** @param {string} field @returns {InternalError} */
export function bad(field) {
  return new InternalError('internal', `error: ledger row field "${field}" is invalid`, { field });
}
