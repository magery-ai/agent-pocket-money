import { usableTimeout } from './checks.mjs';

/** Solana's blockhash stops being valid after roughly a minute, so this is the whole window there. */
export const SVM_WINDOW_CAP_SECONDS = 90;

/**
 * The timeout this client will sign a window from: the offer rule's own bound, so a caller that
 * reaches here with a value that rule would have refused authorizes one second rather than a
 * geological era.
 *
 * @param {unknown} maxTimeoutSeconds
 * @returns {number}
 */
function secondsOf(maxTimeoutSeconds) {
  return usableTimeout(maxTimeoutSeconds) ? /** @type {number} */ (maxTimeoutSeconds) : 1;
}

/**
 * The deadline an EVM payment is authorized until (design: x402 §3.2, §5).
 *
 * `now + maxTimeoutSeconds`, uncapped: rule 6 has already refused any offer outside `1..600`, and
 * Circle's `EIP-3009` enforces the instant on chain, so shortening it here would buy nothing. It
 * would cost two things — an `accepted` that echoes the seller's window over a signature that dies
 * sooner, and a paid request that can outlive the money it carries (`settleTimeoutMs` allows 120 s).
 * A window under six seconds is the seller's problem and APM's: the reference facilitator rejects an
 * authorization that expires that fast, so such an offer pays nothing and lands `failed`. It is not
 * refused outright, because the rule it broke is the facilitator's, not this wallet's.
 *
 * @param {number} now Unix seconds
 * @param {unknown} maxTimeoutSeconds
 * @returns {number}
 */
export function evmWindow(now, maxTimeoutSeconds) {
  return now + secondsOf(maxTimeoutSeconds);
}

/**
 * The deadline an SVM payment is authorized until (design: x402 §5, §11): the shorter of the
 * seller's timeout and ninety seconds, because a blockhash dies about that fast and a payment that
 * outlives its lifetime field is money on hold with no chain that will settle it. That is the
 * chain's limit, not this client's choice, and it is why `x402-window-passed` is expected, not
 * exotic.
 *
 * @param {number} now Unix seconds
 * @param {unknown} maxTimeoutSeconds
 * @returns {number}
 */
export function svmWindow(now, maxTimeoutSeconds) {
  return now + Math.min(secondsOf(maxTimeoutSeconds), SVM_WINDOW_CAP_SECONDS);
}

/**
 * The one door for a caller that knows a family rather than a chain: the ledger row is written
 * before anything is signed and must name the same instant the payload does, so both rules live
 * here and nowhere else (design: x402 §5).
 *
 * @param {'evm' | 'svm'} family
 * @param {number} now Unix seconds
 * @param {unknown} maxTimeoutSeconds
 * @returns {number}
 */
export function windowFor(family, now, maxTimeoutSeconds) {
  // Anything but a stated EVM offer gets the short window: an unread value must never lengthen the
  // time money is on hold.
  return family === 'evm' ? evmWindow(now, maxTimeoutSeconds) : svmWindow(now, maxTimeoutSeconds);
}
