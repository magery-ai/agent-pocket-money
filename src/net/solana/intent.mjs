import { UsageError } from '../../shared/errors.mjs';
import { parseAmount } from '../../shared/amount.mjs';
import { network, selectAsset } from './assets.mjs';
import { normalizeAddress } from './keys.mjs';

/** @typedef {import('../adapter.mjs').Asset} Asset */
/** @typedef {import('../adapter.mjs').SendIntent} SendIntent */

/**
 * Validate the network, asset, destination and amount before anything touches
 * the network or a key.
 *
 * @param {SendIntent} args
 * @returns {{ asset: Asset, to: string, amount: bigint }}
 */
export function checkIntent(args) {
  if (!args || args.network !== network) {
    throw new UsageError('usage', 'usage: the intent must target the solana network', {
      network: args?.network ?? null,
    });
  }
  const asset = selectAsset(args.asset);
  return {
    asset,
    to: normalizeAddress(args.to),
    amount: parseAmount(args.amount, asset.decimals),
  };
}
