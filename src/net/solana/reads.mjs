import { address as brandedAddress } from '@solana/kit';
import { ChainError } from '../../shared/errors.mjs';
import { formatAmount } from '../../shared/amount.mjs';
import { network, nativeAsset, selectAsset, SOL_DECIMALS, USDC_DECIMALS } from './assets.mjs';
import { associatedTokenAddress, feeMessageBase64 } from './tx.mjs';
import { normalizeAddress } from './keys.mjs';
import { checkIntent } from './intent.mjs';
import { chainFailure, isAccountNotFound } from './failures.mjs';

/** @typedef {import('../adapter.mjs').Asset} Asset */
/** @typedef {import('../adapter.mjs').SendIntent} SendIntent */
/** @typedef {import('./rpc.mjs').LatestBlockhash} LatestBlockhash */
/** @typedef {import('./rpc.mjs').SolanaRpc} SolanaRpc */

/**
 * @param {SolanaRpc} rpc
 * @returns {Promise<LatestBlockhash>}
 */
export async function latestBlockhash(rpc) {
  try {
    const { value } = await rpc.getLatestBlockhash().send();
    return value;
  } catch (error) {
    throw chainFailure(error, 'getLatestBlockhash');
  }
}

/**
 * @param {SolanaRpc} rpc
 * @param {string} addressText
 * @param {Asset} asset
 * @param {string} usdcMint
 * @returns {Promise<string>}
 */
export async function balanceOf(rpc, addressText, asset, usdcMint) {
  const owner = normalizeAddress(addressText);
  const canonical = selectAsset(asset);
  if (canonical.symbol === 'SOL') {
    try {
      const { value } = await rpc.getBalance(brandedAddress(owner)).send();
      return formatAmount(value, SOL_DECIMALS);
    } catch (error) {
      throw chainFailure(error, 'getBalance');
    }
  }
  const ata = await associatedTokenAddress(owner, usdcMint);
  try {
    const { value } = await rpc.getTokenAccountBalance(ata).send();
    return formatAmount(BigInt(value.amount), USDC_DECIMALS);
  } catch (error) {
    if (isAccountNotFound(error)) return '0';
    throw chainFailure(error, 'getTokenAccountBalance');
  }
}

/**
 * @param {SolanaRpc} rpc
 * @param {SendIntent} args
 * @returns {Promise<{ amount: string, asset: Asset }>}
 */
export async function estimateFee(rpc, args) {
  const { to } = checkIntent(args);
  const latest = await latestBlockhash(rpc);
  const message = feeMessageBase64({ feePayer: to, latest });
  let value;
  try {
    ({ value } = await rpc.getFeeForMessage(message).send());
  } catch (error) {
    throw chainFailure(error, 'getFeeForMessage');
  }
  if (value === null) {
    throw new ChainError(
      'chain-error',
      'chain-error: the node could not estimate a fee for this transaction',
      { network },
    );
  }
  const buffered = (value * 3n + 1n) / 2n;
  return { amount: formatAmount(buffered, SOL_DECIMALS), asset: nativeAsset() };
}

/**
 * @param {SolanaRpc} rpc
 * @param {string} hash
 * @returns {Promise<'settled'|'failed'|'unknown'>}
 */
export async function statusOf(rpc, hash) {
  let statuses;
  try {
    ({ value: statuses } = await rpc.getSignatureStatuses([hash], { searchTransactionHistory: true }).send());
  } catch (error) {
    throw chainFailure(error, 'getSignatureStatuses');
  }
  const status = statuses[0] ?? null;
  if (status === null) return 'unknown';
  if (status.err !== null && status.err !== undefined) return 'failed';
  return 'settled';
}

/**
 * @param {SolanaRpc} rpc
 * @param {string} to
 * @param {Asset} asset
 * @param {string} usdcMint
 * @returns {Promise<void>}
 */
export async function preflight(rpc, to, asset, usdcMint) {
  const owner = normalizeAddress(to);
  const selected = selectAsset(asset);
  if (selected.symbol === 'SOL') return;
  const ata = await associatedTokenAddress(owner, usdcMint);
  let account;
  try {
    ({ value: account } = await rpc.getAccountInfo(ata, { encoding: 'base64' }).send());
  } catch (error) {
    throw chainFailure(error, 'getAccountInfo');
  }
  if (account === null) {
    throw new ChainError(
      'chain-error',
      `chain-error: the USDC token account for ${owner} does not exist`,
      { network, address: owner, asset: 'USDC' },
    );
  }
}
