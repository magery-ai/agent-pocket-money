import { approveRequest } from '../ops/approve.mjs';
import { cancelRequest } from '../ops/cancel.mjs';
import { listPending } from '../ops/pending.mjs';
import { UsageError } from '../shared/errors.mjs';
import { makePrompt } from './prompt.mjs';
import {
  renderApproveDone,
  renderCancelHuman,
  renderCancelJson,
  renderPendingHuman,
  renderPendingJson,
} from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('node:stream').Readable & { isTTY?: boolean }} Stdin */
/** @typedef {(text: string) => void} Sink */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ home: string, now: Date, cluster: Cluster, stdin: Stdin }} Context */

/**
 * The three approval commands, kept out of `dispatch` so its switch stays thin
 * (§8.1). `approve` builds its prompt before any filesystem work, so a
 * non-TTY run is exit `2` and changes nothing.
 *
 * @param {'approve' | 'cancel' | 'pending'} command
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
export async function runApproval(command, parsed, context, stdout) {
  if (command === 'approve') {
    const id = singleId(parsed, 'approve');
    const code = parsed.flags.code;
    const prompt = code === undefined ? makePrompt({ stdin: context.stdin, stdout }) : undefined;
    const result = await approveRequest({
      home: context.home, id, prompt, code, now: context.now, cluster: context.cluster,
    });
    stdout(renderApproveDone(result));
    return 0;
  }
  if (command === 'cancel') {
    const id = singleId(parsed, 'cancel');
    const result = await cancelRequest({ home: context.home, id, now: context.now });
    stdout(parsed.flags.json
      ? `${JSON.stringify(renderCancelJson(result))}\n`
      : renderCancelHuman(result));
    return 0;
  }

  if (parsed.positionals.length > 0) {
    throw new UsageError('usage', 'usage: pending takes no positional arguments', {
      positionals: parsed.positionals,
    });
  }
  const view = await listPending({ home: context.home, now: context.now });
  stdout(parsed.flags.json
    ? `${JSON.stringify(renderPendingJson(view))}\n`
    : renderPendingHuman(view));
  return 0;
}

/**
 * @param {Parsed} parsed
 * @param {string} command
 * @returns {string}
 */
function singleId(parsed, command) {
  if (parsed.positionals.length !== 1) {
    throw new UsageError('usage', `usage: ${command} takes exactly one request id`, {
      count: parsed.positionals.length,
    });
  }
  return parsed.positionals[0];
}
