import { base, baseSepolia } from 'viem/chains';
import { UsageError } from '../shared/errors.mjs';

/** @typedef {'testnet' | 'mainnet'} Cluster */
/** @typedef {'solana' | 'base'} Network */
/**
 * @typedef {object} ClusterFacts
 * @property {{ rpcUrl: string, usdcMint: string, label: string }} solana
 * @property {{ rpcUrl: string, chainId: number, usdcAddress: string,
 *   chain: import('viem').Chain, label: string }} base
 */

/** The two clusters a wallet may be created for, in display order. @type {Cluster[]} */
export const CLUSTERS = ['testnet', 'mainnet'];

/** The cluster every command uses when `--cluster` is absent. @type {Cluster} */
export const DEFAULT_CLUSTER = 'testnet';

/**
 * Every chain fact for every cluster. Frozen: this is the only module allowed
 * to name an RPC URL, USDC address, chain id or chain label.
 *
 * @type {Readonly<Record<Cluster, ClusterFacts>>}
 */
const FACTS = Object.freeze({
  testnet: Object.freeze({
    solana: Object.freeze({
      rpcUrl: 'https://api.devnet.solana.com',
      usdcMint: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU',
      label: 'devnet',
    }),
    base: Object.freeze({
      rpcUrl: 'https://sepolia.base.org',
      chainId: 84532,
      usdcAddress: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
      chain: baseSepolia,
      label: 'sepolia',
    }),
  }),
  mainnet: Object.freeze({
    solana: Object.freeze({
      rpcUrl: 'https://api.mainnet-beta.solana.com',
      usdcMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
      label: 'mainnet',
    }),
    base: Object.freeze({
      rpcUrl: 'https://mainnet.base.org',
      chainId: 8453,
      usdcAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      chain: base,
      label: 'mainnet',
    }),
  }),
});

/**
 * @param {unknown} value
 * @returns {value is Cluster}
 */
export function isCluster(value) {
  return value === 'testnet' || value === 'mainnet';
}

/**
 * @param {unknown} value
 * @returns {Cluster}
 */
export function assertCluster(value) {
  if (isCluster(value)) return value;
  throw new UsageError(
    'usage',
    `usage: unknown cluster "${value}"; expected testnet or mainnet`,
    { cluster: value },
  );
}

/**
 * @param {unknown} cluster
 * @returns {ClusterFacts}
 */
export function factsFor(cluster) {
  return FACTS[assertCluster(cluster)];
}

/**
 * What a network is called inside a cluster: Solana's devnet, Base's Sepolia,
 * or mainnet for both.
 *
 * @param {unknown} cluster
 * @param {string} network
 * @returns {string}
 */
export function clusterLabel(cluster, network) {
  return factsFor(cluster)[/** @type {Network} */ (network)].label;
}
