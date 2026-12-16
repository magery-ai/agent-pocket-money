import { createInterface } from 'node:readline';
import { UsageError } from '../shared/errors.mjs';

/** @typedef {import('node:stream').Readable & { isTTY?: boolean }} Stdin */
/** @typedef {(text: string) => void} Sink */

const WARNING = [
  'mainnet moves real money.',
  'there is no backup and no recovery.',
  'the limits in the policy are the only guard.',
  'your key files are the only copy; keep them safe.',
  'type mainnet to continue:',
].join('\n');

/**
 * The mainnet create gate, mirroring `prompt.mjs`: non-TTY refuses before any
 * write or readline; otherwise print the five warning lines and read one line.
 * Only the exact trimmed word `mainnet` proceeds. EOF is a usage error.
 *
 * @param {{ stdin: Stdin, stdout: Sink }} io
 * @returns {Promise<void>}
 */
export async function confirmMainnet({ stdin, stdout }) {
  if (stdin.isTTY !== true) {
    throw new UsageError(
      'usage',
      'usage: create --cluster mainnet needs a terminal; run this in a terminal',
      { reason: 'no-tty' },
    );
  }
  stdout(`${WARNING}\n`);
  const answer = await readOneLine(stdin);
  if (answer.trim() !== 'mainnet') {
    throw new UsageError(
      'usage',
      'usage: mainnet was not confirmed; type mainnet to continue',
      { reason: 'not-confirmed' },
    );
  }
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
      'usage: create --cluster mainnet needs the word mainnet; input ended before a line',
      { reason: 'eof' },
    );
  } finally {
    reader.close();
  }
}
