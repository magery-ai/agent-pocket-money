/**
 * Typed failures shared by every layer. Each carries a stable machine token
 * (`reason`), a human-facing message, and optional structured `detail`.
 *
 * Exit codes are deliberately absent: `src/cli/exit.mjs` is the only place
 * that maps an error to a number (design §12).
 */
export class TypedError extends Error {
  /**
   * @param {string} reason stable hyphenated token, never prose
   * @param {string} message human-facing message with a fixed prefix
   * @param {Record<string, unknown>} [detail] secret-free structured context
   */
  constructor(reason, message, detail = {}) {
    super(message);
    this.name = new.target.name;
    this.reason = reason;
    this.detail = detail;
    /** @type {number | undefined} assigned only by `cli/exit.mjs` */
    this.code = undefined;
  }
}

/** Bad flags, malformed configuration, or invalid user input. */
export class UsageError extends TypedError {}

/** A money guard denied the send: per-send or daily limit. */
export class PolicyDenied extends TypedError {}

/** The balance cannot cover the amount plus the fee. */
export class InsufficientFunds extends TypedError {}

/** Too many open `signed` rows for this network. */
export class OpenRows extends TypedError {}

/** Chain, RPC, or preflight failure before signing. */
export class ChainError extends TypedError {}

/** The transaction reverted on chain. */
export class Reverted extends TypedError {}

/** Another process holds the state-wide write lock. */
export class LockHeld extends TypedError {}

/** Confirm mode wrote a request; a human must approve it. */
export class ApprovalRequired extends TypedError {}

/** The approval request is expired, unknown, used, or changed. */
export class ApprovalUnusable extends TypedError {}

/** Too many open approval requests (the cap is ten). */
export class TooManyRequests extends TypedError {}

/** The broadcast outcome is unknown; the row stays `signed`. */
export class UnknownOutcome extends TypedError {}

/** The seller's offer is not one this wallet pays; nothing was signed. */
export class OfferRefused extends TypedError {}

/** A bug in this tool. */
export class InternalError extends TypedError {}
