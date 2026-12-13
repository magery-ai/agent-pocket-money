import { redactRow } from '../../shared/json.mjs';

/** @typedef {import('../../ledger/schema.mjs').Row} Row */
/** @typedef {import('../../ledger/schema.mjs').SignedRow} SignedRow */

/**
 * The §8.1 history block, oldest first. A resolution row prints the terms of
 * the `signed` row it references, so the amount and recipient are never lost.
 * Amounts stay canonical (R14).
 *
 * @param {{ rows: Row[] }} view
 * @returns {string}
 */
export function renderHistoryHuman(view) {
  if (view.rows.length === 0) return '';
  /** @type {Map<string, SignedRow>} */
  const signedById = new Map();
  for (const row of view.rows) if (row.type === 'signed') signedById.set(row.id, row);

  const lines = view.rows.map((row) => {
    const signed = row.type === 'signed' ? row : signedById.get(row.ref);
    if (signed === undefined) return `${row.ts}  -  -  -  -  ${row.type}`;
    return `${row.ts}  ${signed.network}  ${signed.asset}  ${signed.amount}  to ${signed.to}  ${row.type}`;
  });
  return `${lines.join('\n')}\n`;
}

/**
 * The §8.1 JSON shape. `redactRow` is applied here as well as in the op so the
 * secret `raw` bytes can never leave the process (§13).
 *
 * @param {{ rows: Row[] }} view
 * @returns {{ rows: Array<Record<string, unknown>> }}
 */
export function renderHistoryJson(view) {
  return {
    rows: view.rows.map((row) => redactRow(/** @type {Record<string, unknown>} */ (/** @type {unknown} */ (row)))),
  };
}
