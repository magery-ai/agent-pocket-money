import { UsageError } from '../shared/errors.mjs';
import * as base from './base.mjs';
import * as solana from './solana.mjs';

/** @typedef {import('./adapter.mjs').ChainAdapter} ChainAdapter */

/**
 * The real adapters, keyed by the network names the CLI accepts. Later tasks
 * swap the stubs for full implementations without changing this map.
 *
 * @type {{ solana: ChainAdapter, base: ChainAdapter }}
 */
export const defaultAdapters = { solana, base };

/**
 * @param {string} network
 * @returns {ChainAdapter}
 */
export function adapterFor(network) {
  if (network === 'solana') return defaultAdapters.solana;
  if (network === 'base') return defaultAdapters.base;
  throw new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}

/**
 * How long an unresolved broadcast may stay open before it is expired.
 * Solana blockhashes expire in about 90 seconds; a Base nonce never expires.
 *
 * @param {string} network
 * @returns {number | null}
 */
export function expiryMsFor(network) {
  if (network === 'solana') return 90_000;
  if (network === 'base') return null;
  throw new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}
