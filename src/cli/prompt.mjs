import { createInterface } from 'node:readline';
import { UsageError } from '../shared/errors.mjs';
import { renderApprovePrompt } from './render/approve.mjs';

/** @typedef {import('./render/approve.mjs').ApproveView} ApproveView */
/** @typedef {import('node:stream').Readable & { isTTY?: boolean }} Stdin */
/** @typedef {(text: string) => void} Sink */

/**
 * The only part of `approve` that touches stdin. `node:readline` is the one
 * allowed input mechanism (§8.1); no other module reads a terminal.
 *
 * Construction is the TTY gate: without a terminal the caller throws before
 * any filesystem work, so a non-interactive run exits `2` and changes nothing.
 * The returned function prints the §8.1 block via the injected stdout, asks
 * for the amount, and reads exactly one line. EOF is a usage error rather than
 * a silent empty string.
 *
 * @param {{ stdin: Stdin, stdout: Sink }} io
 * @returns {(view: ApproveView) => Promise<string>}
 */
export function makePrompt({ stdin, stdout }) {
  if (stdin.isTTY !== true) {
    throw new UsageError(
      'usage',
      'usage: approve needs a terminal; run this in a terminal',
      { reason: 'no-tty' },
    );
  }
  return async (view) => {
    stdout(renderApprovePrompt(view));
    stdout('type the amount to approve: ');
    return readOneLine(stdin);
  };
}

/**
 * @param {Stdin} stdin
 * @returns {Promise<string>}
 */
async function readOneLine(stdin) {
  const reader = createInterface({ input: stdin, terminal: false });
  try {
    for await (const line of reader) return line;
    throw new UsageError(
      'usage',
      'usage: approve needs a typed amount; input ended before a line',
      { reason: 'eof' },
    );
  } finally {
    reader.close();
  }
}
