import { InsufficientFunds } from '../shared/errors.mjs';
import { checkLimits, units } from './limits.mjs';

/** The native asset that pays the fee on each network. */
/** @type {Record<string, string>} */
const NATIVE_ASSET = { solana: 'SOL', base: 'ETH' };

/**
 * The three money guards, in order: per-send, daily, then funds. Equal to a
 * limit is allowed; the fee is never part of the daily budget. Pure: no I/O,
 * no clock, no network (design §11.1).
 *
 * @param {{
 *   policy: Record<string, unknown>,
 *   policyPath: string,
 *   network: string,
 *   asset: string,
 *   amount: bigint,
 *   fee: bigint,
 *   isNative: boolean,
 *   nativeBalance: bigint,
 *   tokenBalance: bigint,
 *   spentToday: bigint,
 *   address: string,
 * }} input
 * @returns {void}
 */
export function checkGuards(input) {
  const {
    network, asset, amount, fee,
    isNative, nativeBalance, tokenBalance, address,
  } = input;
  checkLimits(input);

  if (isNative) {
    if (amount + fee > nativeBalance) {
      throw fundsError(asset, 'amount plus fee', {
        amount: units(amount),
        fee: units(fee),
        balance: units(nativeBalance),
        shortfall: units(amount + fee - nativeBalance),
        address,
      });
    }
    return;
  }

  if (tokenBalance < amount) {
    throw fundsError(asset, 'amount', {
      amount: units(amount),
      fee: units(fee),
      balance: units(tokenBalance),
      shortfall: units(amount - tokenBalance),
      address,
    });
  }

  const feeAsset = NATIVE_ASSET[network] ?? asset;
  if (fee > nativeBalance) {
    throw fundsError(feeAsset, 'fee', {
      amount: units(amount),
      fee: units(fee),
      balance: units(nativeBalance),
      shortfall: units(fee - nativeBalance),
      address,
    });
  }
}

/**
 * @param {string} asset short symbol the message must name
 * @param {string} cover what the balance failed to cover
 * @param {Record<string, string>} extra structured detail, including shortfall and address
 * @returns {InsufficientFunds}
 */
function fundsError(asset, cover, extra) {
  const { shortfall, address } = extra;
  return new InsufficientFunds(
    'insufficient-funds',
    `insufficient: ${asset} balance does not cover ${cover}; `
      + `shortfall ${shortfall} ${asset} base units; top up ${address}`,
    { asset, ...extra },
  );
}
