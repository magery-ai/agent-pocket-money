import { appendRow, readRows } from '../ledger/append.mjs';
import { fold, isTerms } from '../ledger/fold.mjs';
import { withLock } from '../ledger/lock.mjs';
import { revokedRow } from '../ledger/schema.mjs';
import { UsageError } from '../shared/errors.mjs';
import { newUlid } from '../shared/id.mjs';
import { adapterFor } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').Network} Network */
/** @typedef {'signed' | 'x402'} TermsType */
/**
 * @typedef {{ id: string, ref: string, to: string, network: Network, type: TermsType,
 *   hash: string | null }} Match
 */
/**
 * @typedef {{ cluster: Cluster, network: Network | 'both', to: string, revoked: number,
 *   ids: string[], refs: string[], types: TermsType[], hashes: Array<string | null> }} RevokeView
 */

/**
 * `revoke <address>`: the append-only way to take a payee back out of the
 * allowlist. Every `open` row that commits money on the active cluster — a `signed`
 * send or an `x402` payment — whose canonical `to` equals the address gets one
 * `revoked` resolution row, so `knownPayees` drops the payee and the next payment
 * asks a human again. A row that is already settled, failed, expired or revoked is
 * history and stays exactly as it is: nothing is signed, nothing is broadcast, no
 * row is rewritten. Read, fold and append share one state lock, so a concurrent
 * send cannot interleave.
 *
 * Two consequences of the append-only shape are deliberate, and they are the same two
 * for both row kinds. A `revoked` row leaves `fold`'s open set, so it stops reserving
 * today's `maxPerDay` and stops counting toward the three open rows; and the chain is
 * never asked about it again, so a transfer that did land stays landed and a payment
 * the seller still holds stays redeemable until `validBefore`. That is why the view
 * carries the hash where one exists: `status <hash>` is the only way left to find out.
 * An `x402` row has no hash at all — this wallet broadcast nothing — so its `hash` is
 * `null` and the printed line says so rather than inventing a lookup to run.
 *
 * @param {{ home: string, address: string, network?: string, adapters: Adapters,
 *   now?: Date, cluster: Cluster }} args
 * @returns {Promise<RevokeView>}
 */
export async function revoke({ home, address, network, adapters, now = new Date(), cluster }) {
  const canonical = canonicalFor(address, network, adapters);
  return withLock(home, () => {
    const rows = readRows(home);
    const { stateOf } = fold(rows, now, cluster);
    /** @type {Match[]} */
    const matches = [];
    for (const row of rows) {
      if (!isTerms(row) || row.cluster !== cluster) continue;
      if (canonical[row.network] === undefined || row.to !== canonical[row.network]) continue;
      if (stateOf.get(row.id) !== 'open') continue;
      matches.push({
        id: newUlid(now), ref: row.id, to: row.to, network: row.network,
        type: row.type, hash: row.type === 'signed' ? row.hash : null,
      });
    }
    if (matches.length === 0) throw noOpenPayment(address, cluster, network);
    for (const match of matches) {
      appendRow(home, revokedRow({
        id: match.id, ts: now.toISOString(), ref: match.ref, reason: 'manual',
      }));
    }
    return view(cluster, matches, address);
  });
}

/**
 * The canonical form of the typed address, per network in scope. With `--network`,
 * only that adapter's form is accepted and a bad one is a usage error. Without it,
 * the address is canonical on every network that can name it: an Ethereum address is
 * never valid base58 and a Solana address is never `0x` plus 40 hex, so requiring both
 * to accept it would leave the flagless form unable to revoke anything. An address
 * neither network accepts is malformed, and that stays a usage error.
 *
 * @param {string} address
 * @param {string | undefined} network
 * @param {Adapters} adapters
 * @returns {Record<string, string | undefined>}
 */
function canonicalFor(address, network, adapters) {
  /** @type {Record<string, string | undefined>} */
  const canonical = { solana: undefined, base: undefined };
  if (network !== undefined) {
    const adapter = adapterFor(network, adapters);
    canonical[adapter.network] = adapter.normalizeAddress(address);
    return canonical;
  }
  /** @type {UsageError[]} */
  const rejected = [];
  for (const name of ['solana', 'base']) {
    try {
      canonical[name] = adapters[/** @type {Network} */ (name)].normalizeAddress(address);
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;
      rejected.push(error);
    }
  }
  if (rejected.length === 2) {
    throw new UsageError(
      'usage',
      `usage: "${address}" is not a Solana base58 address or a Base 0x-prefixed Ethereum address`,
      { address },
    );
  }
  return canonical;
}

/**
 * @param {Cluster} cluster
 * @param {Match[]} matches
 * @param {string} address
 * @returns {RevokeView}
 */
function view(cluster, matches, address) {
  const networks = [...new Set(matches.map((match) => match.network))];
  const tos = [...new Set(matches.map((match) => match.to))];
  return {
    cluster,
    network: networks.length === 1 ? networks[0] : 'both',
    to: tos.length === 1 ? tos[0] : address,
    revoked: matches.length,
    ids: matches.map((match) => match.id),
    refs: matches.map((match) => match.ref),
    types: matches.map((match) => match.type),
    hashes: matches.map((match) => match.hash),
  };
}

/**
 * @param {string} address
 * @param {Cluster} cluster
 * @param {string | undefined} network
 * @returns {UsageError}
 */
function noOpenPayment(address, cluster, network) {
  const scope = network === undefined ? ` on ${cluster}` : ` for ${network} on ${cluster}`;
  return new UsageError(
    'usage',
    `usage: no open payment to ${address}${scope};`
    + ' run: agent-pocket-money history --unresolved',
    { address, cluster, ...(network === undefined ? {} : { network }) },
  );
}
