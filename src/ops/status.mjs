import { readRows } from '../ledger/append.mjs';
import { isTerms } from '../ledger/fold.mjs';
import { DEFAULT_CLUSTER } from '../net/cluster.mjs';
import { ChainError, UsageError } from '../shared/errors.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('../ledger/schema.mjs').X402Row} X402Row */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ network: Network, cluster: Cluster }} Recorded */
/** @typedef {{ hash: string, network: Network, cluster: Cluster, outcome: Outcome }} StatusView */
/** @typedef {'settled' | 'failed' | 'unknown'} Outcome */

/**
 * The network and cluster the ledger already recorded for a transaction hash: a
 * `signed` row's own fields, or the terms row a `settled` row references (§8,
 * §11.3). An x402 settlement lands here through its `x402` row. `null` when the
 * hash is unknown.
 *
 * @param {string} home
 * @param {string} hash
 * @returns {Recorded | null}
 */
export function recordedCluster(home, hash) {
  return clusterFor(readRows(home), hash);
}

/**
 * The read-only `status` op (§8, §11.3, invariant 3): ask the chain about one
 * hash and report the answer. It never takes the lock, never appends a row and
 * never resolves. The network and cluster come from the caller or, when
 * omitted, from the ledger; an unrecorded hash needs `--network`.
 *
 * @param {{ home: string, hash: string, network?: Network, cluster?: Cluster,
 *   adapters: Adapters }} args
 * @returns {Promise<StatusView>}
 */
export async function showStatus({ home, hash, network, cluster, adapters }) {
  const recorded = network === undefined || cluster === undefined
    ? recordedCluster(home, hash)
    : null;
  const selectedNetwork = network ?? recorded?.network ?? null;
  if (selectedNetwork === null) throw unknownHash(hash);
  const selectedCluster = cluster ?? recorded?.cluster ?? DEFAULT_CLUSTER;
  const outcome = await askStatus(adapters[selectedNetwork], selectedNetwork, hash);
  return { hash, network: selectedNetwork, cluster: selectedCluster, outcome };
}

/**
 * @param {Row[]} rows
 * @param {string} hash
 * @returns {Recorded | null}
 */
function clusterFor(rows, hash) {
  for (const row of rows) {
    if (row.type === 'signed' && row.hash === hash) {
      return { network: row.network, cluster: row.cluster };
    }
  }
  for (const row of rows) {
    if (row.type !== 'settled' || row.hash !== hash) continue;
    const terms = findTerms(rows, row.ref);
    return terms === undefined ? null : { network: terms.network, cluster: terms.cluster };
  }
  return null;
}

/**
 * The row a `settled` row points at, of either kind: a `pay` settlement references
 * an `x402` row, and that row is where the network and cluster are recorded.
 *
 * @param {Row[]} rows
 * @param {string} id
 * @returns {SignedRow | X402Row | undefined}
 */
function findTerms(rows, id) {
  for (const row of rows) {
    if (isTerms(row) && row.id === id) return row;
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
