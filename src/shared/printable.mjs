/**
 * The one rule for a string written by somebody else that APM keeps or prints as
 * its own line: bound it, and print only what survives the bound.
 *
 * A settlement answer is text from a machine that is selling something to this
 * wallet, and `pay` copies the transaction id and the failure reason out of it into
 * `ledger.jsonl` and onto stdout. Unchecked, that text can carry a newline, which
 * lets it end the printed record and add a line the operator believes APM wrote — a
 * forged `tx:` line, or a row that looks like the ledger's own — and it can carry
 * ESC, which is how an ANSI CSI sequence reaches a terminal and repaints it or sets
 * its title. It can also be enormous. A response body is different: `pay` prints it
 * verbatim, because the seller's answer is the product, and it is never stored.
 *
 * `printableLine` removes all three problems at once by refusing to represent them:
 * every code unit outside printable ASCII becomes `?`, the result is trimmed, and it
 * is cut to `TEXT_MAX`. Nothing is escaped, because an escape a human has to decode
 * is an escape they will not read. It runs where the seller's text is parsed, so
 * what the ledger is asked to store is already safe to print, and `validate.mjs`
 * checks the same rule on the way in rather than repairing it here.
 */

/** The longest single line of foreign text APM keeps. */
export const TEXT_MAX = 128;

/** Any code unit that is not printable ASCII: NUL, CR, LF, TAB, ESC, DEL, C1, non-ASCII. */
const UNPRINTABLE = /[^\x20-\x7e]/g;

/**
 * One printable line from a value that may be anything at all.
 *
 * A non-string yields `''`, so a caller that requires a non-empty line rejects a
 * missing field for the same reason it rejects a blank one: there is no text to
 * keep. Whitespace is trimmed before anything is mapped, so a value that is only
 * newlines and tabs yields `''` too — it said nothing — while a control character
 * that stands among real characters becomes `?`, which shows the operator that
 * something was there without letting it speak. The result never contains a newline,
 * never contains ESC, and never exceeds `max`.
 *
 * @param {unknown} value
 * @param {number} [max]
 * @returns {string}
 */
export function printableLine(value, max = TEXT_MAX) {
  if (typeof value !== 'string') return '';
  return value.trim().replace(UNPRINTABLE, '?').slice(0, max);
}
