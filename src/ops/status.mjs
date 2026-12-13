import { readRows } from '../ledger/append.mjs';
import { ChainError, UsageError } from '../shared/errors.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {'settled' | 'failed' | 'unknown'} Outcome */
/** @typedef {{ hash: string, network: Network, outcome: Outcome }} StatusView */

/**
 * The network the ledger already recorded for a transaction hash: a `signed`
 * row's own network, or the `signed` row a `settled` row references (§8,
 * §11.3). `null` when the hash is unknown.
 *
 * @param {string} home
 * @param {string} hash
 * @returns {Network | null}
 */
export function recordedNetwork(home, hash) {
  return networkFor(readRows(home), hash);
}

/**
 * The read-only `status` op (§8, §11.3, invariant 3): ask the chain about one
 * hash and report the answer. It never takes the lock, never appends a row and
 * never resolves. The network comes from the caller or, when omitted, from the
 * ledger; an unrecorded hash needs `--network`.
 *
 * @param {{ home: string, hash: string, network?: Network, adapters: Adapters }} args
 * @returns {Promise<StatusView>}
 */
export async function showStatus({ home, hash, network, adapters }) {
  const recorded = network ?? recordedNetwork(home, hash);
  if (recorded === null) throw unknownHash(hash);
  const outcome = await askStatus(adapters[recorded], recorded, hash);
  return { hash, network: recorded, outcome };
}

/**
 * @param {Row[]} rows
 * @param {string} hash
 * @returns {Network | null}
 */
function networkFor(rows, hash) {
  for (const row of rows) {
    if (row.type === 'signed' && row.hash === hash) return row.network;
  }
  for (const row of rows) {
    if (row.type !== 'settled' || row.hash !== hash) continue;
    const signed = findSigned(rows, row.ref);
    return signed === undefined ? null : signed.network;
  }
  return null;
}

/**
 * @param {Row[]} rows
 * @param {string} id
 * @returns {SignedRow | undefined}
 */
function findSigned(rows, id) {
  for (const row of rows) {
    if (row.type === 'signed' && row.id === id) return row;
  }
  return undefined;
}

/**
 * One `statusOf` call. A typed `ChainError` keeps its own message; anything
 * else is wrapped so SDK prose and raw bytes never reach the user (§12).
 *
 * @param {ChainAdapter} adapter
 * @param {Network} network
 * @param {string} hash
 * @returns {Promise<Outcome>}
 */
async function askStatus(adapter, network, hash) {
  try {
    return await adapter.statusOf(hash);
  } catch (error) {
    if (error instanceof ChainError) throw error;
    throw new ChainError(
      'chain-error',
      `chain-error: the ${network} status call failed`,
      { network, hash },
    );
  }
}

/** @param {string} hash @returns {UsageError} */
function unknownHash(hash) {
  return new UsageError(
    'usage',
    'usage: status needs --network when the hash is not in the ledger',
    { hash },
  );
}
