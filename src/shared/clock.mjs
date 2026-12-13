const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;

/**
 * The UTC calendar day of an instant, as `YYYY-MM-DD`.
 *
 * Local time is never consulted: budgets reset at UTC midnight (§9).
 *
 * @param {Date} date
 * @returns {string}
 */
export function utcDay(date) {
  return date.toISOString().slice(0, 10);
}

/**
 * Whole minutes until the next UTC midnight, as `Hh Mm` with no padding.
 *
 * Minutes round up so a countdown stays truthful until the reset; exactly at
 * midnight it reports the full day, `24h 0m`.
 *
 * @param {Date} now
 * @returns {string}
 */
export function resetCountdown(now) {
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  const minutes = Math.ceil((nextMidnight - now.getTime()) / MS_PER_MINUTE);
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  return `${hours}h ${minutes % MINUTES_PER_HOUR}m`;
}
