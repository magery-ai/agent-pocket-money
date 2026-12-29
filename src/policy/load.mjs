import { readFileSync } from 'node:fs';
import { parseAmount } from '../shared/amount.mjs';
import { UsageError } from '../shared/errors.mjs';
import { policyPath } from '../shared/paths.mjs';
import { readClusterField } from './cluster-field.mjs';

/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ maxPerSend: bigint, maxPerDay: bigint }} AssetLimits */
/** @typedef {'confirm' | 'allowlist' | 'auto'} PolicyMode */
/** @typedef {{ cluster: Cluster, legacyLayout: boolean, mode: PolicyMode, solana: { SOL: AssetLimits, USDC: AssetLimits }, base: { ETH: AssetLimits, USDC: AssetLimits } }} Policy */

/** Base-unit decimals per asset; USDC has the same scale on both networks. */
/** @type {Record<string, number>} */
const DECIMALS = { SOL: 9, ETH: 18, USDC: 6 };

/**
 * Read and validate `$home/policy.json`. The schema is closed by default: a
 * missing file, a missing asset or key, a non-decimal limit, or a missing or
 * invalid `mode` is a `UsageError` (exit 2), never a silent default (§6.1).
 * The three modes are `confirm`, `allowlist` and `auto`; an existing file is
 * never rewritten here, so a stored mode survives every command.
 *
 * @param {string} home
 * @returns {Policy}
 */
export function loadPolicy(home) {
  const path = policyPath(home);
  const data = readDocument(path);
  const mode = readMode(data, path);
  return {
    ...readClusterField(data, path),
    mode,
    solana: {
      SOL: readAsset(data, path, 'solana', 'SOL'),
      USDC: readAsset(data, path, 'solana', 'USDC'),
    },
    base: {
      ETH: readAsset(data, path, 'base', 'ETH'),
      USDC: readAsset(data, path, 'base', 'USDC'),
    },
  };
}

/** @param {string} path @returns {Record<string, unknown>} */
function readDocument(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw broken(path, `cannot read policy file ${path}`);
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw broken(path, `policy file ${path} is not valid JSON`);
  }
  if (!isRecord(value)) {
    throw broken(path, `policy file ${path} must contain a JSON object`);
  }
  return value;
}

/** @param {Record<string, unknown>} data @param {string} path @returns {PolicyMode} */
function readMode(data, path) {
  const mode = data.mode;
  if (mode !== 'confirm' && mode !== 'allowlist' && mode !== 'auto') {
    throw new UsageError(
      'usage',
      `usage: policy file ${path} field "mode" must be "confirm", "allowlist" or "auto"`,
      { path, field: 'mode' },
    );
  }
  return mode;
}

/**
 * @param {Record<string, unknown>} data
 * @param {string} path
 * @param {string} network
 * @param {string} asset
 * @returns {AssetLimits}
 */
function readAsset(data, path, network, asset) {
  const prefix = `${network}.${asset}`;
  const networkData = asRecord(data[network], path, network);
  const assetData = asRecord(networkData[asset], path, prefix);
  return {
    maxPerSend: readLimit(assetData.maxPerSend, path, `${prefix}.maxPerSend`, DECIMALS[asset]),
    maxPerDay: readLimit(assetData.maxPerDay, path, `${prefix}.maxPerDay`, DECIMALS[asset]),
  };
}

/** @param {unknown} value @param {string} path @param {string} key @param {number} decimals @returns {bigint} */
function readLimit(value, path, key, decimals) {
  if (typeof value !== 'string') throw limitError(path, key);
  try {
    return parseAmount(value, decimals);
  } catch {
    throw limitError(path, key);
  }
}

/** @param {string} path @param {string} key @returns {UsageError} */
function limitError(path, key) {
  return new UsageError(
    'usage',
    `usage: policy file ${path} key ${key} must be a non-negative decimal string`,
    { path, key },
  );
}

/** @param {unknown} value @param {string} path @param {string} field @returns {Record<string, unknown>} */
function asRecord(value, path, field) {
  if (!isRecord(value)) {
    throw new UsageError(
      'usage',
      `usage: policy file ${path} field "${field}" must be an object`,
      { path, field },
    );
  }
  return value;
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** @param {string} path @param {string} message @returns {UsageError} */
function broken(path, message) {
  return new UsageError('usage', `usage: ${message}`, { path });
}
