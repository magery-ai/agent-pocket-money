import {
  ChainMismatchError,
  FeeCapTooLowError,
  FeeConflictError,
  FeePayerNonceMismatchError,
  InsufficientFundsError,
  IntrinsicGasTooHighError,
  IntrinsicGasTooLowError,
  InvalidChainIdError,
  MaxFeePerGasTooLowError,
  NonceMaxValueError,
  NonceTooHighError,
  NonceTooLowError,
  TipAboveFeeCapError,
  TransactionReceiptNotFoundError,
  TransactionTypeNotSupportedError,
} from 'viem';
import { ChainError } from '../../shared/errors.mjs';
import { network } from './assets.mjs';

/**
 * Wrap an unexpected RPC failure as exit-8 chain failure. Never include
 * arguments, amounts or key material in the detail.
 *
 * @param {unknown} error
 * @param {string} method
 * @returns {ChainError}
 */
export function chainFailure(error, method) {
  if (error instanceof ChainError) return error;
  return new ChainError(
    'chain-error',
    `chain-error: the base rpc ${method} call failed`,
    { network, method },
  );
}

/**
 * Wrap a broadcast throw (ruling R29). Only a provable pre-acceptance
 * validation rejection is definitive; transport and ambiguous failures keep
 * the non-definitive shape so the signed row stays open.
 *
 * @param {unknown} error
 * @returns {ChainError}
 */
export function broadcastFailure(error) {
  if (error instanceof ChainError) return error;
  if (isDefinitiveRejection(error)) {
    return new ChainError(
      'chain-error',
      'chain-error: the base node rejected the transaction',
      { network, method: 'broadcast', definitive: true },
    );
  }
  return chainFailure(error, 'sendRawTransaction');
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isDefinitiveRejection(error) {
  const text = messagesOf(error).join('\n');
  if (AMBIGUOUS.test(text)) return false;
  if (DEFINITIVE.some((type) => error instanceof type)) return true;
  return DEFINITIVE_MESSAGE.test(text);
}

/** @type {Array<new (...args: never[]) => Error>} */
const DEFINITIVE = [
  ChainMismatchError,
  FeeCapTooLowError,
  FeeConflictError,
  FeePayerNonceMismatchError,
  InsufficientFundsError,
  IntrinsicGasTooHighError,
  IntrinsicGasTooLowError,
  InvalidChainIdError,
  MaxFeePerGasTooLowError,
  NonceMaxValueError,
  NonceTooHighError,
  NonceTooLowError,
  TipAboveFeeCapError,
  TransactionTypeNotSupportedError,
];

/** Transport and already-known failures are never a node rejection. */
const AMBIGUOUS = /timeout|timed out|etimedout|econnreset|econnrefused|enotfound|enetunreach|fetch failed|socket hang up|network error|aborted|abort error|already known|already imported|known transaction|transaction already|already processed/i;

/** Documented node messages for the conservative rejection set. */
const DEFINITIVE_MESSAGE = /insufficient funds|exceeds transaction sender account balance|outoffunds|nonce too low|nonce too high|nonce has max value|lower than the current nonce|higher than the next one expected|intrinsic gas too low|intrinsic gas too high|gas limit below intrinsic|replacement transaction underpriced|underpriced|invalid sender|invalid from|invalid chain id|chain id mismatch|chainid mismatch|unsupported chain id|fee cap less than block base fee|max fee per gas less than block base fee|tip higher than fee cap|max priority fee per gas higher than max fee per gas|transaction type not valid/i;

/**
 * Collect message text from an SDK error and its wrapped causes. Used only for
 * classification; none of it is copied into a typed error.
 *
 * @param {unknown} error
 * @returns {string[]}
 */
function messagesOf(error) {
  /** @type {string[]} */
  const messages = [];
  /** @type {Set<object>} */
  const seen = new Set();
  /**
   * @param {unknown} value
   * @param {number} depth
   * @returns {void}
   */
  const visit = (value, depth) => {
    if (value === null || value === undefined || depth > 4) return;
    if (typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const record = /** @type {Record<string, unknown>} */ (value);
    for (const key of /** @type {const} */ (['message', 'shortMessage', 'details'])) {
      if (typeof record[key] === 'string') messages.push(record[key]);
    }
    visit(record.cause, depth + 1);
    const context = record.context;
    if (context !== null && typeof context === 'object') {
      const fields = /** @type {Record<string, unknown>} */ (context);
      if (typeof fields.__serverMessage === 'string') messages.push(fields.__serverMessage);
    }
  };
  visit(error, 0);
  return messages;
}

/**
 * A missing receipt is an unknown outcome, never a failed one. viem reports it
 * with a dedicated error class; accept a matching name too so a wrapped error
 * from another layer still maps to `unknown`.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isReceiptNotFound(error) {
  const candidate = /** @type {{ name?: unknown }} */ (error);
  return error instanceof TransactionReceiptNotFoundError
    || candidate?.name === 'TransactionReceiptNotFoundError';
}
