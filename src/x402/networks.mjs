/**
 * The payable networks, as CAIP-2 identifiers (design: x402 §4). This table is
 * the whole of what `pay` can spend on: an offer naming anything else is
 * refused, not adapted. No RPC URL belongs here — `src/net/cluster.mjs` owns
 * endpoints, and a test asserts this directory names none.
 */

/** @typedef {'evm' | 'svm'} Family */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../net/cluster.mjs').Network} Network */

/**
 * @typedef {object} X402Network
 * @property {Family} family
 * @property {Cluster} cluster
 * @property {Network} network
 * @property {string} label
 */

const EVM_MAINNET = 'eip155:8453';
const EVM_SEPOLIA = 'eip155:84532';
const SVM_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const SVM_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';

/**
 * @typedef {Readonly<Record<string, X402Network>>} NetworkTable
 * @param {NetworkTable} table
 * @returns {readonly string[]}
 */
function keysInOrder(table) {
  return Object.freeze(Object.keys(table));
}

/** @type {NetworkTable} */
const NETWORKS = Object.freeze({
  [EVM_MAINNET]: Object.freeze({ family: 'evm', cluster: 'mainnet', network: 'base', label: 'mainnet' }),
  [EVM_SEPOLIA]: Object.freeze({ family: 'evm', cluster: 'testnet', network: 'base', label: 'sepolia' }),
  [SVM_MAINNET]: Object.freeze({ family: 'svm', cluster: 'mainnet', network: 'solana', label: 'mainnet' }),
  [SVM_DEVNET]: Object.freeze({ family: 'svm', cluster: 'testnet', network: 'solana', label: 'devnet' }),
});

/** The four payable chains, in the order `networks --json` prints them. */
export const X402_CAIP2 = keysInOrder(NETWORKS);

/** The table itself, frozen. */
export const X402_NETWORKS = NETWORKS;

/**
 * @param {unknown} caip2
 * @returns {X402Network | undefined}
 */
export function x402Network(caip2) {
  if (typeof caip2 !== 'string') return undefined;
  return Object.prototype.hasOwnProperty.call(NETWORKS, caip2) ? NETWORKS[caip2] : undefined;
}

export { EVM_MAINNET, EVM_SEPOLIA, SVM_MAINNET, SVM_DEVNET };
