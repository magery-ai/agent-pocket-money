import { createBaseAdapter } from './base/adapter.mjs';

export { createBaseAdapter, DEFAULT_RPC_URL } from './base/adapter.mjs';
export { assets, network } from './base/assets.mjs';

/**
 * The default adapter talks to Base Sepolia. Constructing it does not make a
 * network request; every RPC call happens inside a method.
 */
export const base = createBaseAdapter();

export const addressOf = base.addressOf;
export const normalizeAddress = base.normalizeAddress;
export const balanceOf = base.balanceOf;
export const estimateFee = base.estimateFee;
export const buildAndSign = base.buildAndSign;
export const broadcast = base.broadcast;
export const statusOf = base.statusOf;
export const preflight = base.preflight;
