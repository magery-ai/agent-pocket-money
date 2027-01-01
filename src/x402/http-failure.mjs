import { ChainError } from '../shared/errors.mjs';

/**
 * Name a seller request that failed: a timeout APM armed itself, or a transport that
 * never reached the host. The seller's words are never repeated: an attacker writes them.
 *
 * @param {unknown} error
 * @param {string} host
 * @param {number} timeoutMs
 * @param {AbortSignal} signal
 * @returns {ChainError}
 */
export function transportFailure(error, host, timeoutMs, signal) {
  const name = /** @type {{ name?: string }} */ (error)?.name;
  const aborted = name === 'TimeoutError' || name === 'AbortError' || signal.aborted;
  const reason = aborted ? 'http-timeout' : 'http-transport';
  const message = aborted
    ? `network: the seller did not answer within ${Math.round(timeoutMs / 1000)} s (${host})`
    : `network: the seller could not be reached (${host})`;
  return new ChainError(reason, message, { reason, host });
}
