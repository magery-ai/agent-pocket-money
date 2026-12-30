import { isCluster } from '../net/cluster.mjs';
import { parseAmount } from '../shared/amount.mjs';
import { utcDay } from '../shared/clock.mjs';
import { InternalError } from '../shared/errors.mjs';

/** @typedef {import('./schema.mjs').Row} Row */
/** @typedef {import('./schema.mjs').SignedRow} SignedRow */
/** @typedef {import('./schema.mjs').ResolutionRow} ResolutionRow */
/** @typedef {import('./schema.mjs').RowState} RowState */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ settled: bigint, open: bigint }} Totals */
/** @typedef {{ [network: string]: { [asset: string]: Totals } }} ByAsset */

/** Base-unit decimals per asset; USDC has the same scale on both networks. */
/** @type {Record<string, number>} */
const DECIMALS = { SOL: 9, ETH: 18, USDC: 6 };

/**
 * Pure reservation fold. Open `signed` rows reserve, settled rows keep their
 * amount on the signed day, and failed/expired/revoked release. A state is
 * `'settled' | 'failed' | 'expired' | 'revoked' | 'open'`; only rows signed on
 * `utcDay(now)` and belonging to the active cluster contribute to `byAsset`;
 * `stateOf` and `openRows` are global.
 *
 * @param {Row[]} rows
 * @param {Date} now
 * @param {Cluster} cluster
 * @returns {{ stateOf: Map<string, RowState>, openRows: SignedRow[], byAsset: ByAsset }}
 */
export function fold(rows, now, cluster) {
  if (!isCluster(cluster)) {
    throw new InternalError('internal', `error: ledger fold cluster "${cluster}" is invalid`, {
      field: 'cluster', cluster,
    });
  }
  const day = utcDay(now);
  /** @type {Map<string, SignedRow>} */
  const signedById = new Map();
  /** @type {Map<string, ResolutionRow>} */
  const resolvedByRef = new Map();
  for (const row of rows) {
    if (row.type === 'signed') signedById.set(row.id, row);
    else resolvedByRef.set(row.ref, row);
  }

  /** @type {Map<string, RowState>} */
  const stateOf = new Map();
  /** @type {SignedRow[]} */
  const openRows = [];
  const byAsset = emptyTotals();
  for (const row of signedById.values()) {
    const resolution = resolvedByRef.get(row.id);
    const state = resolution === undefined ? 'open' : resolution.type;
    stateOf.set(row.id, state);
    if (state === 'open') openRows.push(row);
    if (row.day !== day || row.cluster !== cluster) continue;
    const totals = byAsset[row.network][row.asset];
    if (state === 'settled') totals.settled += units(row);
    else if (state === 'open') totals.open += units(row);
  }
  return { stateOf, openRows, byAsset };
}

/**
 * Payees this wallet has already sent to on one cluster and network: the `to` of
 * every signed row that is not failed, expired or revoked, so an open row counts as
 * well — the transaction was built and signed. Matching is on the canonical address as
 * the ledger stores it; the caller canonicalizes the incoming `--to`. No day
 * filter: the allowlist is the wallet's history, not today's spend. Pure; no I/O.
 *
 * @param {Row[]} rows
 * @param {Cluster} cluster
 * @param {string} network
 * @returns {Set<string>}
 */
export function knownPayees(rows, cluster, network) {
  /** @type {Map<string, SignedRow>} */
  const signedById = new Map();
  /** @type {Map<string, ResolutionRow>} */
  const resolvedByRef = new Map();
  for (const row of rows) {
    if (row.type === 'signed') signedById.set(row.id, row);
    else resolvedByRef.set(row.ref, row);
  }
  /** @type {Set<string>} */
  const payees = new Set();
  for (const row of signedById.values()) {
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

/** @param {SignedRow} row @returns {bigint} */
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
