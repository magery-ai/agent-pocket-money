import { readRows } from '../ledger/append.mjs';
import { fold } from '../ledger/fold.mjs';
import { redactRow } from '../shared/json.mjs';

/** @typedef {import('../ledger/schema.mjs').Row} Row */
/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {'solana' | 'base'} Network */

/**
 * The read-only `history` op (§8.1, §11.3): ledger rows oldest first, with no
 * lock, no resolution and no chain call. `--network`/`--asset` match a signed
 * row's own fields or, for a resolution row, the signed row it references; a
 * filtered resolution row with no reference is dropped. `--unresolved` keeps
 * only rows the fold still sees as open. Every row leaves without `raw`.
 *
 * @param {{ home: string, network?: Network, asset?: string, unresolved?: boolean,
 *   now?: Date }} args
 * @returns {{ rows: Row[] }}
 */
export function listHistory({ home, network, asset, unresolved = false, now = new Date() }) {
  const rows = readRows(home);
  /** @type {Map<string, SignedRow>} */
  const signedById = new Map();
  for (const row of rows) if (row.type === 'signed') signedById.set(row.id, row);
  const stateOf = unresolved ? fold(rows, now).stateOf : null;
  const filtering = network !== undefined || asset !== undefined;

  const selected = rows.filter((row) => {
    if (unresolved && stateOf !== null) {
      if (row.type !== 'signed' || stateOf.get(row.id) !== 'open') return false;
    }
    if (!filtering) return true;
    const terms = row.type === 'signed' ? row : signedById.get(row.ref);
    if (terms === undefined) return false;
    if (network !== undefined && terms.network !== network) return false;
    if (asset !== undefined && terms.asset !== asset) return false;
    return true;
  });

  return { rows: /** @type {Row[]} */ (/** @type {unknown} */ (selected.map((row) => redactRow(row)))) };
}
