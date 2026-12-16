import { UsageError } from '../../shared/errors.mjs';

/** @typedef {import('../adapter.mjs').Asset} Asset */

/** @type {'base'} */
export const network = 'base';

export const ETH_DECIMALS = 18;
export const USDC_DECIMALS = 6;

/**
 * The two assets this adapter supports.
 *
 * @returns {Asset[]}
 */
export function assets() {
  return [
    { symbol: 'ETH', network, decimals: ETH_DECIMALS },
    { symbol: 'USDC', network, decimals: USDC_DECIMALS },
  ];
}

/**
 * The fee asset for every Base transfer.
 *
 * @returns {Asset}
 */
export function nativeAsset() {
  return { symbol: 'ETH', network, decimals: ETH_DECIMALS };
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
    || (asset.symbol !== 'ETH' && asset.symbol !== 'USDC')
  ) {
    throw new UsageError(
      'usage',
      'usage: the base adapter supports ETH and USDC only',
      { symbol: asset?.symbol ?? null, network: asset?.network ?? null },
    );
  }
  return asset.symbol === 'USDC'
    ? { symbol: 'USDC', network, decimals: USDC_DECIMALS }
    : { symbol: 'ETH', network, decimals: ETH_DECIMALS };
}
