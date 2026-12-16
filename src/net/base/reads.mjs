import { ChainError } from '../../shared/errors.mjs';
import { formatAmount } from '../../shared/amount.mjs';
import {
  ETH_DECIMALS,
  USDC_DECIMALS,
  nativeAsset,
  network,
  selectAsset,
} from './assets.mjs';
import { normalizeAddress } from './keys.mjs';
import { checkIntent } from './intent.mjs';
import { chainFailure, isReceiptNotFound } from './failures.mjs';
import { ERC20_ABI, paymentCall, readFees } from './tx.mjs';

/** @typedef {import('../adapter.mjs').Asset} Asset */
/** @typedef {import('../adapter.mjs').SendIntent} SendIntent */
/** @typedef {import('./client.mjs').BaseClient} BaseClient */

/**
 * @param {BaseClient} client
 * @param {string} addressText
 * @param {Asset} asset
 * @param {string} usdcAddress
 * @returns {Promise<string>}
 */
export async function balanceOf(client, addressText, asset, usdcAddress) {
  const owner = normalizeAddress(addressText);
  const selected = selectAsset(asset);

  if (selected.symbol === 'ETH') {
    let value;
    try {
      value = await client.getBalance({ address: owner });
    } catch (error) {
      throw chainFailure(error, 'getBalance');
    }
    return formatAmount(value, ETH_DECIMALS);
  }

  let value;
  try {
    value = await client.readContract({
      address: /** @type {`0x${string}`} */ (usdcAddress),
      abi: ERC20_ABI,
      functionName: 'balanceOf',
      args: [owner],
    });
  } catch (error) {
    throw chainFailure(error, 'readContract');
  }
  if (typeof value !== 'bigint') {
    throw new ChainError(
      'chain-error',
      'chain-error: the USDC balance response was not an integer',
      { network, method: 'readContract' },
    );
  }
  return formatAmount(value, USDC_DECIMALS);
}

/**
 * `eth_estimateGas` × `maxFeePerGas`, multiplied by 1.5 and rounded up in wei.
 *
 * @param {BaseClient} client
 * @param {SendIntent} args
 * @param {string} usdcAddress
 * @returns {Promise<{ amount: string, asset: Asset }>}
 */
export async function estimateFee(client, args, usdcAddress) {
  const { asset, to, amount } = checkIntent(args);
  const call = paymentCall(asset, to, amount, usdcAddress);
  const fees = await readFees(client);

  let gas;
  try {
    gas = await client.estimateGas(call);
  } catch (error) {
    throw chainFailure(error, 'estimateGas');
  }

  const base = gas * fees.maxFeePerGas;
  const buffered = (base * 3n + 1n) / 2n;
  return { amount: formatAmount(buffered, ETH_DECIMALS), asset: nativeAsset() };
}

/**
 * A missing receipt is `unknown` (never `failed`); a reverted receipt is
 * `failed`; a successful one is `settled`. Any other answer is an error.
 *
 * @param {BaseClient} client
 * @param {string} hash
 * @returns {Promise<'settled'|'failed'|'unknown'>}
 */
export async function statusOf(client, hash) {
  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash });
  } catch (error) {
    if (isReceiptNotFound(error)) return 'unknown';
    throw chainFailure(error, 'getTransactionReceipt');
  }
  if (receipt.status === 'success') return 'settled';
  if (receipt.status === 'reverted') return 'failed';
  throw new ChainError(
    'chain-error',
    'chain-error: the receipt reported an unknown status',
    { network, method: 'getTransactionReceipt' },
  );
}

/**
 * Base needs no destination setup: an ETH address always exists and an ERC-20
 * transfer to any address is valid. Validate, then do nothing (design §10.2).
 *
 * @param {string} to
 * @param {Asset} asset
 * @returns {Promise<void>}
 */
export async function preflight(to, asset) {
  normalizeAddress(to);
  selectAsset(asset);
}
