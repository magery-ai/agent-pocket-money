import { isCluster } from '../net/cluster.mjs';
import { parseAmount } from '../shared/amount.mjs';
import { utcDay } from '../shared/clock.mjs';
import { bad, checkLine } from './line.mjs';
import { hostOf } from '../shared/url.mjs';

/** `bad` lives in `line.mjs` with the other field errors; rows are validated here. */
export { bad };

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
  else if (row.type === 'x402') validateX402(row);
  else if (row.type === 'settled' || row.type === 'failed' || row.type === 'expired'
    || row.type === 'revoked') {
    validateResolution(row);
  } else throw bad('type');
}

/** @param {Record<string, unknown>} row */
function validateSigned(row) {
  readPayment(row);
  checkText(row.hash, 'hash');
  checkText(row.raw, 'raw');
}

/**
 * An x402 row is the terms of a payment this wallet signed and never broadcast: no hash
 * and no raw, and instead the endpoint it bought and from whom, and a window that says
 * when the row stopped being money (design: x402 §5). `pay` is the only writer.
 *
 * @param {Record<string, unknown>} row
 */
function validateX402(row) {
  if (row.asset !== 'USDC') throw bad('asset');
  if (row.fee !== '0') throw bad('fee');
  readPayment(row);
  checkText(row.host, 'host');
  if (hostOf(row.url) !== row.host) throw bad('url');
  if (row.feeAsset !== ASSETS[readNetwork(row.network)][0]) throw bad('feeAsset');
  if (parseAmount(/** @type {string} */ (row.amount), DECIMALS.USDC) === 0n) throw bad('amount');
  checkTs(row.validBefore, 'validBefore');
  if (Date.parse(String(row.validBefore)) <= Date.parse(String(row.ts))) throw bad('validBefore');
}

/**
 * The fields every terms row carries: money, on a day, to an address, under a
 * cluster. Both types reserve against these, so both are read the same way.
 *
 * @param {Record<string, unknown>} row
 */
function readPayment(row) {
  readCluster(row.cluster);
  const network = readNetwork(row.network);
  const asset = readAsset(row.asset);
  if (!ASSETS[network].includes(asset)) throw bad('asset');
  if (row.day !== utcDay(new Date(/** @type {string} */ (row.ts)))) throw bad('day');
  checkText(row.to, 'to');
  checkMoney(row.amount, DECIMALS[asset], 'amount');
  const feeAsset = readAsset(row.feeAsset);
  checkMoney(row.fee, DECIMALS[feeAsset], 'fee');
  if (row.approvalId !== undefined) checkId(row.approvalId, 'approvalId');
}

/** @param {Record<string, unknown>} row */
function validateResolution(row) {
  checkId(row.ref, 'ref');
  if (row.type === 'settled') checkLine(row.hash, 'hash');
  else if (row.type === 'failed') checkLine(row.error, 'error');
  else checkLine(row.reason, 'reason');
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

