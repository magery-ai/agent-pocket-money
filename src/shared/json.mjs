import { createHash } from 'node:crypto';

/**
 * Render a JSON value with object keys sorted at every depth and no
 * whitespace, so equal values always produce equal bytes (design §6.3).
 *
 * Arrays keep their order; scalars use `JSON.stringify`, which also handles
 * string escaping. Inputs are already JSON-safe: callers hash plain data.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const record = /** @type {Record<string, unknown>} */ (value);
    const fields = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * Hash the four intent fields exactly as the pending file stores them.
 *
 * `to` and `amount` must already be canonical, and `asset` is the symbol
 * string; normalizing here would let two spellings share one hash (§6.3).
 *
 * @param {{network: string, asset: string, to: string, amount: string}} intent
 * @returns {string} lowercase sha256 hex
 */
export function intentHash({ network, asset, to, amount }) {
  const json = canonicalJson({ network, asset, to, amount });
  return createHash('sha256').update(json).digest('hex');
}

/**
 * Copy a ledger row without its secret `raw` bytes, keeping every other field.
 *
 * @param {Record<string, unknown>} row
 * @returns {Record<string, unknown>}
 */
export function redactRow(row) {
  const copy = { ...row };
  delete copy.raw;
  return copy;
}
