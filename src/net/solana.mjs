import { createSolanaAdapter } from './solana/adapter.mjs';

export { createSolanaAdapter, DEFAULT_RPC_URL } from './solana/adapter.mjs';
export { assets, network } from './solana/assets.mjs';

/**
 * The default adapter talks to Solana Devnet. Constructing it does not make a
 * network request; every RPC call happens inside a method.
 */
export const solana = createSolanaAdapter();

export const addressOf = solana.addressOf;
export const normalizeAddress = solana.normalizeAddress;
export const balanceOf = solana.balanceOf;
export const estimateFee = solana.estimateFee;
export const buildAndSign = solana.buildAndSign;
export const broadcast = solana.broadcast;
export const statusOf = solana.statusOf;
export const preflight = solana.preflight;
