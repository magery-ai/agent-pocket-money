import {
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_PROGRAM_FOR_EXECUTION,
  SOLANA_ERROR__TRANSACTION_ERROR__PROGRAM_ACCOUNT_NOT_FOUND,
  isSolanaError,
} from '@solana/kit';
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
    `chain-error: the solana rpc ${method} call failed`,
    { network, method },
  );
}

/**
 * Wrap a broadcast throw (ruling R29). Only a provable pre-acceptance
 * validation rejection is definitive; transport, timeout and already-processed
 * failures keep the non-definitive shape so the signed row stays open.
 *
 * @param {unknown} error
 * @returns {ChainError}
 */
export function broadcastFailure(error) {
  if (error instanceof ChainError) return error;
  if (isDefinitiveRejection(error)) {
    return new ChainError(
      'chain-error',
      'chain-error: the solana node rejected the transaction',
      { network, method: 'broadcast', definitive: true },
    );
  }
  return chainFailure(error, 'sendTransaction');
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isDefinitiveRejection(error) {
  const text = messageOf(error);
  if (AMBIGUOUS.test(text)) return false;
  if (isSolanaError(error) && DEFINITIVE_CODES.some((code) => isSolanaError(error, code))) {
    return true;
  }
  return DEFINITIVE_MESSAGE.test(text);
}

/**
 * Codes the node returns before accepting the transaction.
 *
 * @type {import('@solana/kit').SolanaErrorCode[]}
 */
const DEFINITIVE_CODES = [
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_RENT,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_PROGRAM_FOR_EXECUTION,
  SOLANA_ERROR__TRANSACTION_ERROR__PROGRAM_ACCOUNT_NOT_FOUND,
];

/** Transport and already-seen failures are never a node rejection. */
const AMBIGUOUS = /timeout|timed out|etimedout|econnreset|econnrefused|enotfound|fetch failed|socket hang up|network error|aborted|abort error|already known|already imported|already processed|has already been processed/i;

/** Documented node messages for the conservative rejection set. */
const DEFINITIVE_MESSAGE = /transaction simulation failed|blockhash not found|blockhash expired|program account not found|invalid program for execution|insufficient funds for fee|insufficient funds for rent/i;

/**
 * Kit hides server prose under `context.__serverMessage` in production, so
 * inspect the structured fields as well as the rendered message. Used only for
 * classification; nothing is copied into a typed error.
 *
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  const candidate = /** @type {any} */ (error);
  return [
    candidate?.message,
    candidate?.context?.__serverMessage,
    candidate?.cause?.message,
    candidate?.cause?.context?.__serverMessage,
  ].filter((text) => typeof text === 'string').join('\n');
}

/**
 * The node reports a missing token account as an RPC error, not a zero
 * balance. A wallet with no USDC ATA simply holds zero.
 *
 * Kit hides the server text under `context.__serverMessage` in production, so
 * inspect the structured fields as well as the rendered message. Only an
 * explicit "account not found" indication counts; anything else must still
 * surface as a chain error.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isAccountNotFound(error) {
  const candidate = /** @type {any} */ (error);
  return isMissingAccountMessage(candidate?.message)
    || isMissingAccountMessage(candidate?.context?.__serverMessage)
    || isMissingAccountMessage(candidate?.cause?.message)
    || isMissingAccountMessage(candidate?.cause?.context?.__serverMessage);
}

/**
 * @param {unknown} text
 * @returns {boolean}
 */
function isMissingAccountMessage(text) {
  return typeof text === 'string' && /could not find account|account\s*not\s*found/i.test(text);
}
