import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { redactRow } from '../shared/json.mjs';

/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {'solana' | 'base'} Network */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */

/**
 * The read-only `history` op (§8.1, §11.3): ledger rows oldest first, with no
 * lock, no resolution and no chain call. Rows belong to the active cluster
 * unless `allClusters`; a resolution row inherits the cluster of the signed
 * row it references. `--network`/`--asset` match a signed row's own fields or,
 * a resolution row, the signed row it references; a filtered resolution row
 * with no reference is dropped. `--unresolved` keeps only rows the fold still
 * sees as open. Every row leaves without `raw`.
 *
 * @param {{ home: string, cluster: Cluster, allClusters?: boolean,
 *   network?: Network, asset?: string, unresolved?: boolean, now?: Date }} args
 * @returns {{ rows: Row[], allClusters: boolean }}
 */
export function listHistory({
  home, cluster, allClusters = false, network, asset, unresolved = false, now = new Date(),
}) {
  const rows = readRows(home);
  /** @type {Map<string, SignedRow>} */
  const signedById = new Map();
  for (const row of rows) if (row.type === 'signed') signedById.set(row.id, row);
  const stateOf = unresolved ? fold(rows, now, cluster).stateOf : null;
  const filtering = network !== undefined || asset !== undefined;

  /** @type {Row[]} */
  const selected = [];
  for (const row of rows) {
    if (unresolved && stateOf !== null) {
      if (row.type !== 'signed' || stateOf.get(row.id) !== 'open') continue;
    }
    const terms = row.type === 'signed' ? row : signedById.get(row.ref);
    if (filtering) {
      if (terms === undefined) continue;
      if (network !== undefined && terms.network !== network) continue;
      if (asset !== undefined && terms.asset !== asset) continue;
    }
    if (!allClusters && terms !== undefined && terms.cluster !== cluster) continue;
    selected.push(withCluster(row, terms));
  }

  return {
    rows: /** @type {Row[]} */ (/** @type {unknown} */ (selected.map((row) => redactRow(
      /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (row)),
    )))),
    allClusters,
  };
}

/**
 * @param {Row} row
 * @param {SignedRow | undefined} signed
 * @returns {Row}
 */
function withCluster(row, signed) {
  if (row.type === 'signed' || signed === undefined) return row;
  return /** @type {Row} */ (/** @type {unknown} */ ({ ...row, cluster: signed.cluster }));
}
