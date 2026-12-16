import { encodeFunctionData, keccak256, parseAbi } from 'viem';
import { ChainError, UsageError } from '../../shared/errors.mjs';
import { network } from './assets.mjs';
import { chainFailure } from './failures.mjs';

/** @typedef {import('../adapter.mjs').Asset} Asset */
/** @typedef {import('./client.mjs').BaseClient} BaseClient */

/** The two ERC-20 functions this tool needs. */
export const ERC20_ABI = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
]);

/**
 * @typedef {object} PaymentCall
 * @property {`0x${string}`} to
 * @property {bigint} [value]
 * @property {`0x${string}`} [data]
 */

/**
 * The JSON-RPC call shape for one payment: a value transfer for ETH or an
 * ERC-20 `transfer` to the cluster's USDC contract.
 *
 * @param {Asset} asset
 * @param {string} to canonical recipient
 * @param {bigint} amount integer base units
 * @param {string} usdcAddress
 * @returns {PaymentCall}
 */
export function paymentCall(asset, to, amount, usdcAddress) {
  const recipient = /** @type {`0x${string}`} */ (to);
  if (asset.symbol === 'ETH') return { to: recipient, value: amount };
  return {
    to: /** @type {`0x${string}`} */ (usdcAddress),
    data: encodeFunctionData({
      abi: ERC20_ABI,
      functionName: 'transfer',
      args: [recipient, amount],
    }),
  };
}

/**
 * Read EIP-1559 fee fields from the latest block. A node that omits them is a
 * chain failure, not a silently wrong fee.
 *
 * @param {BaseClient} client
 * @returns {Promise<{ maxFeePerGas: bigint, maxPriorityFeePerGas: bigint }>}
 */
export async function readFees(client) {
  let fees;
  try {
    fees = await client.estimateFeesPerGas();
  } catch (error) {
    throw chainFailure(error, 'estimateFeesPerGas');
  }
  const { maxFeePerGas, maxPriorityFeePerGas } = fees;
  if (typeof maxFeePerGas !== 'bigint' || typeof maxPriorityFeePerGas !== 'bigint') {
    throw new ChainError(
      'chain-error',
      'chain-error: the node could not estimate EIP-1559 fees',
      { network },
    );
  }
  return { maxFeePerGas, maxPriorityFeePerGas };
}

/**
 * Build and sign one payment locally. Nonce and gas come from the node, the
 * signature is produced by the key; no signed bytes are broadcast here.
 *
 * @param {BaseClient} client
 * @param {import('viem/accounts').PrivateKeyAccount} account
 * @param {PaymentCall} call
 * @param {number} chainId
 * @returns {Promise<{ hash: string, raw: string }>}
 */
export async function signPayment(client, account, call, chainId) {
  const from = account.address.toLowerCase();
  let nonce;
  try {
    nonce = await client.getTransactionCount({ address: from, blockTag: 'pending' });
  } catch (error) {
    throw chainFailure(error, 'getTransactionCount');
  }
  const fees = await readFees(client);

  let gas;
  try {
    gas = await client.estimateGas({ account: from, ...call });
  } catch (error) {
    throw chainFailure(error, 'estimateGas');
  }

  /** @type {import('viem').TransactionSerializableEIP1559} */
  const transaction = {
    chainId,
    type: 'eip1559',
    nonce,
    gas,
    maxFeePerGas: fees.maxFeePerGas,
    maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
    ...call,
  };

  let raw;
  try {
    raw = await account.signTransaction(transaction);
  } catch {
    throw new UsageError('usage', 'usage: the key could not be used to sign', { label: 'key' });
  }
  return { hash: keccak256(raw), raw };
}
