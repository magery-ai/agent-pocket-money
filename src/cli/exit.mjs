import {
  ApprovalRequired,
  ApprovalUnusable,
  ChainError,
  InsufficientFunds,
  LockHeld,
  OfferRefused,
  OpenRows,
  PolicyDenied,
  Reverted,
  TooManyRequests,
  TypedError,
  UnknownOutcome,
  UsageError,
} from '../shared/errors.mjs';

/**
 * The single error-to-exit-code mapping (design §12). The classes carry no
 * numeric codes; this function assigns `error.code` and returns it.
 *
 * @param {unknown} error
 * @returns {number}
 */
export function exitCodeFor(error) {
  const code = codeOf(error);
  if (error instanceof TypedError) error.code = code;
  return code;
}

/**
 * @param {unknown} error
 * @returns {number}
 */
function codeOf(error) {
  if (error instanceof UsageError) return 2;
  if (error instanceof PolicyDenied) return error.reason === 'daily-limit' ? 4 : 3;
  if (error instanceof InsufficientFunds) return 6;
  if (error instanceof UnknownOutcome) return 5;
  if (error instanceof OpenRows) return 7;
  if (error instanceof ChainError) return 8;
  if (error instanceof Reverted) return 9;
  if (error instanceof LockHeld) return 10;
  if (error instanceof ApprovalRequired) return 11;
  if (error instanceof ApprovalUnusable) return 12;
  if (error instanceof TooManyRequests) return 13;
  if (error instanceof OfferRefused) return 14;
  return 1;
}
