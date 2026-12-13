import { UsageError } from '../../shared/errors.mjs';

/** @typedef {import('../adapter.mjs').Asset} Asset */

/** @type {'solana'} */
export const network = 'solana';

export const SOL_DECIMALS = 9;
export const USDC_DECIMALS = 6;

/** Circle's USDC mint on Solana Devnet. Fixed for v0.1 (design §10.1). */
export const USDC_MINT = '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU';

/**
 * The two assets v0.1 supports on Solana Devnet.
 *
 * @returns {Asset[]}
 */
export function assets() {
  return [
    { symbol: 'SOL', network, decimals: SOL_DECIMALS },
    { symbol: 'USDC', network, decimals: USDC_DECIMALS },
  ];
}

/**
 * The fee asset for every Solana transfer.
 *
 * @returns {Asset}
 */
export function nativeAsset() {
  return { symbol: 'SOL', network, decimals: SOL_DECIMALS };
}

/**
 * Check an asset belongs to this adapter and return its canonical form, so a
 * caller cannot smuggle in different decimals.
 *
 * @param {Asset | undefined} asset
 * @returns {Asset}
 */
export function selectAsset(asset) {
  if (
    asset === undefined
    || asset.network !== network
    || (asset.symbol !== 'SOL' && asset.symbol !== 'USDC')
  ) {
    throw new UsageError(
      'usage',
      'usage: the solana adapter supports SOL and USDC only',
      { symbol: asset?.symbol ?? null, network: asset?.network ?? null },
    );
  }
  return asset.symbol === 'USDC'
    ? { symbol: 'USDC', network, decimals: USDC_DECIMALS }
    : { symbol: 'SOL', network, decimals: SOL_DECIMALS };
}
