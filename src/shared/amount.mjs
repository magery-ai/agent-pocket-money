import { UsageError } from './errors.mjs';

/** A non-negative decimal literal: digits with an optional fraction. */
const DECIMAL = /^[0-9]+(?:\.[0-9]+)?$/;

/**
 * Parse a non-negative decimal string into integer base units.
 *
 * Rejects signs, commas, exponents, whitespace and excess fraction digits, so
 * every caller sees exactly the BigInt the user meant (design §12).
 *
 * @param {string} text
 * @param {number} decimals
 * @returns {bigint}
 */
export function parseAmount(text, decimals) {
  assertDecimals(decimals);
  if (typeof text !== 'string' || text !== text.trim() || !DECIMAL.test(text)) {
    throw invalidAmount(text, decimals);
  }
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) {
    throw new UsageError(
      'usage',
      `usage: amount "${text}" has more than ${decimals} decimal places`,
      { amount: text, decimals },
    );
  }
  return BigInt(whole + fraction.padEnd(decimals, '0'));
}

/**
 * Render integer base units as the canonical decimal string: no sign, no
 * thousands separators, and no trailing fraction zeros (so `0n` is `"0"`).
 *
 * @param {bigint} units
 * @param {number} decimals
 * @returns {string}
 */
export function formatAmount(units, decimals) {
  assertDecimals(decimals);
  if (typeof units !== 'bigint' || units < 0n) {
    throw new UsageError(
      'usage',
      'usage: amount must be a non-negative integer in base units',
      { amountType: typeof units, decimals },
    );
  }
  if (decimals === 0) return units.toString();

  const padded = units.toString().padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, '');
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

/**
 * Canonical decimal string for use in intents and approvals.
 *
 * @param {string} text
 * @param {number} decimals
 * @returns {string}
 */
export function normalizeAmount(text, decimals) {
  return formatAmount(parseAmount(text, decimals), decimals);
}

/**
 * @param {number} decimals
 * @returns {void}
 */
function assertDecimals(decimals) {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new UsageError(
      'usage',
      'usage: decimals must be a non-negative integer',
      { decimals: String(decimals) },
    );
  }
}

/**
 * @param {unknown} text
 * @param {number} decimals
 * @returns {UsageError}
 */
function invalidAmount(text, decimals) {
  const detail = typeof text === 'string'
    ? { amount: text, decimals }
    : { amountType: typeof text, decimals };
  return new UsageError(
    'usage',
    'usage: amount must be a non-negative decimal string such as "1.25"',
    detail,
  );
}
