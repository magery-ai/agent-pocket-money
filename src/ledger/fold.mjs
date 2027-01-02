import { isCluster } from '../net/cluster.mjs';
import { parseAmount } from '../shared/amount.mjs';
import { utcDay } from '../shared/clock.mjs';
import { InternalError } from '../shared/errors.mjs';

/** @typedef {import('./schema.mjs').Row} Row */
/** @typedef {import('./schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./schema.mjs').X402Row} X402Row */
/** @typedef {import('./schema.mjs').ResolutionRow} ResolutionRow */
/** @typedef {import('./schema.mjs').RowState} RowState */
/** @typedef {SignedRow | X402Row} TermsRow */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** `open` also holds an expired `x402` row's amount: not provably unpaid. See `fold`. */
/** @typedef {{ settled: bigint, open: bigint }} Totals */
/** @typedef {{ [network: string]: { [asset: string]: Totals } }} ByAsset */

/** Base-unit decimals per asset; USDC has the same scale on both networks. */
/** @type {Record<string, number>} */
const DECIMALS = { SOL: 9, ETH: 18, USDC: 6 };

/**
 * A row that commits money: `signed` for a transaction this wallet broadcast,
 * `x402` for an authorization it signed for a seller to broadcast. Both reserve
 * today's limit, both are what a resolution row points at, and neither is a
 * resolution — which is why the fold keys on this and not on `type === 'signed'`.
 *
 * @param {Row} row
 * @returns {row is TermsRow}
 */
export function isTerms(row) {
  return row.type === 'signed' || row.type === 'x402';
}

/**
 * Pure reservation fold. Open terms rows reserve, settled rows keep their amount on
 * the signed day, and failed/revoked release, as does the expiry of a `signed` row —
 * that transaction is one this wallet broadcast and can look up. The expiry of an
 * `x402` row keeps its amount counted for the day: the seller may have redeemed the
 * authorization and no chain can be asked here. States are `settled`, `failed`,
 * `expired`, `revoked` or `open`; only rows signed on `utcDay(now)` on the active
 * cluster contribute to `byAsset`, while `stateOf` and `openRows` stay global.
 *
 * @param {Row[]} rows
 * @param {Date} now
 * @param {Cluster} cluster
 * @returns {{ stateOf: Map<string, RowState>, openRows: TermsRow[], byAsset: ByAsset }}
 */
export function fold(rows, now, cluster) {
  if (!isCluster(cluster)) {
    throw new InternalError('internal', `error: ledger fold cluster "${cluster}" is invalid`, {
      field: 'cluster', cluster,
    });
  }
  const day = utcDay(now);
  /** @type {Map<string, TermsRow>} */
  const termsById = new Map();
  /** @type {Map<string, ResolutionRow>} */
  const resolvedByRef = new Map();
  for (const row of rows) {
    if (isTerms(row)) termsById.set(row.id, row);
    else resolvedByRef.set(row.ref, row);
  }

  /** @type {Map<string, RowState>} */
  const stateOf = new Map();
  /** @type {TermsRow[]} */
  const openRows = [];
  const byAsset = emptyTotals();
  for (const row of termsById.values()) {
    const resolution = resolvedByRef.get(row.id);
    const state = resolution === undefined ? 'open' : resolution.type;
    stateOf.set(row.id, state);
    if (state === 'open') openRows.push(row);
    if (row.day !== day || row.cluster !== cluster) continue;
    const totals = byAsset[row.network][row.asset];
    if (state === 'settled') totals.settled += units(row);
    else if (state === 'open') totals.open += units(row);
    else if (state === 'expired' && row.type === 'x402') totals.open += units(row);
  }
  return { stateOf, openRows, byAsset };
}

/**
 * Payees this wallet has already paid on one cluster and network: the `to` of
 * every terms row that is not failed, expired or revoked, so an open row counts as
 * well — the transaction was built and signed, the authorization was signed. A
 * settled x402 payment makes that endpoint a known payee, which is how
 * `allowlist` learns a seller without any code of its own. Matching is on the
 * canonical address as the ledger stores it; the caller canonicalizes the
 * incoming `--to`. No day filter: the allowlist is the wallet's history, not
 * today's spend. Pure; no I/O.
 *
 * @param {Row[]} rows
 * @param {Cluster} cluster
 * @param {string} network
 * @returns {Set<string>}
 */
export function knownPayees(rows, cluster, network) {
  /** @type {Map<string, TermsRow>} */
  const termsById = new Map();
  /** @type {Map<string, ResolutionRow>} */
  const resolvedByRef = new Map();
  for (const row of rows) {
    if (isTerms(row)) termsById.set(row.id, row);
    else resolvedByRef.set(row.ref, row);
  }
  /** @type {Set<string>} */
  const payees = new Set();
  for (const row of termsById.values()) {
    if (row.cluster !== cluster || row.network !== network) continue;
    const state = resolvedByRef.get(row.id);
    if (state !== undefined && state.type !== 'settled') continue;
    payees.add(row.to);
  }
  return payees;
}

/**
 * Today's committed total for one network and asset: settled plus open. A key
 * absent from `byAsset` counts as zero.
 *
 * @param {ByAsset} byAsset
 * @param {string} network
 * @param {string} asset
 * @returns {bigint}
 */
export function spentToday(byAsset, network, asset) {
  const totals = byAsset[network]?.[asset];
  if (totals === undefined) return 0n;
  return totals.settled + totals.open;
}

/** @param {TermsRow} row @returns {bigint} */
function units(row) {
  return parseAmount(row.amount, DECIMALS[row.asset]);
}

/** @returns {ByAsset} */
function emptyTotals() {
  return {
    solana: { SOL: zero(), USDC: zero() },
    base: { ETH: zero(), USDC: zero() },
  };
}

/** @returns {Totals} */
function zero() {
  return { settled: 0n, open: 0n };
}
