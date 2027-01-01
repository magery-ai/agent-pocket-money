import { getAddress } from 'viem';
import { x402Network } from './networks.mjs';

/**
 * The USDC facts per payable chain (design: x402 §4). Every row is a contract
 * or mint this tool already knows from `src/net/cluster.mjs`; the EVM rows add
 * the EIP-712 domain, because an authorization signed under the wrong name is
 * an authorization the token contract rejects.
 *
 * @typedef {object} X402Asset
 * @property {string} asset
 * @property {number} decimals
 * @property {number} [chainId]
 * @property {{ name: string, version: string }} [domain]
 */

/** The only asset this client pays with. */
export const X402_ASSET = 'USDC';

/** USDC is six decimals on all four chains. */
export const X402_DECIMALS = 6;

/** @type {Readonly<Record<string, X402Asset>>} */
const ASSETS = Object.freeze({
  'eip155:8453': Object.freeze({
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    decimals: X402_DECIMALS,
    chainId: 8453,
    domain: Object.freeze({ name: 'USD Coin', version: '2' }),
  }),
  'eip155:84532': Object.freeze({
    asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    decimals: X402_DECIMALS,
    chainId: 84532,
    domain: Object.freeze({ name: 'USDC', version: '2' }),
  }),
  'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp': Object.freeze({
    asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    decimals: X402_DECIMALS,
  }),
  'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1': Object.freeze({
    asset: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
    decimals: X402_DECIMALS,
  }),
});

/**
 * @param {unknown} caip2
 * @returns {X402Asset | undefined}
 */
export function x402Asset(caip2) {
  if (typeof caip2 !== 'string') return undefined;
  return Object.prototype.hasOwnProperty.call(ASSETS, caip2) ? ASSETS[caip2] : undefined;
}

/**
 * The EVM chain id, or undefined on an SVM row.
 *
 * @param {unknown} caip2
 * @returns {number | undefined}
 */
export function chainId(caip2) {
  return x402Asset(caip2)?.chainId;
}

/**
 * Does the seller's `asset` name the USDC of this chain? Hex addresses are
 * case-insensitive, so both sides go through `getAddress`; base58 is not, so an
 * SPL mint is compared exactly. Anything malformed is simply not USDC.
 *
 * @param {unknown} caip2
 * @param {unknown} text
 * @returns {boolean}
 */
export function sameAsset(caip2, text) {
  const row = x402Asset(caip2);
  const network = x402Network(caip2);
  if (!row || typeof text !== 'string') return false;
  if (network?.family !== 'evm') return text === row.asset;
  try {
    return getAddress(text) === getAddress(row.asset);
  } catch {
    return false;
  }
}

/**
 * The checksummed form of an EVM address, or the text itself when it cannot be
 * checksummed — callers validate addresses before they use this.
 *
 * @param {string} text
 * @returns {string}
 */
export function evmAddress(text) {
  try {
    return getAddress(text);
  } catch {
    return text;
  }
}
