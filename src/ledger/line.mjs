import { InternalError } from '../shared/errors.mjs';
import { printableLine } from '../shared/printable.mjs';

/**
 * The two pieces the ledger needs to say a field is wrong, kept out of
 * `validate.mjs` so that file stays the row shapes and this one stays the rule for
 * a single line of text.
 *
 * @param {string} field @returns {InternalError}
 */
export function bad(field) {
  return new InternalError('internal', `error: ledger row field "${field}" is invalid`, { field });
}

/**
 * A resolution row's `hash`, `error` or `reason` is a line the operator is shown and
 * a line `history` will print again from disk, so each must arrive here already
 * bounded and printable: non-empty, one line, no control characters, at most
 * `TEXT_MAX` characters. Anything else means a writer skipped `printableLine`, which
 * is a bug in this process and not a corrupted file, so it throws the same way every
 * other invalid field does and the ledger refuses the row.
 *
 * Terms rows are not checked this way: their `raw` is base64 of a whole transaction
 * and their `to` is an address, both longer than one line by nature.
 *
 * @param {unknown} value
 * @param {string} field
 * @returns {void}
 */
export function checkLine(value, field) {
  if (typeof value !== 'string' || value === '' || printableLine(value) !== value) {
    throw bad(field);
  }
}
