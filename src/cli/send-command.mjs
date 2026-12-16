import { send } from '../ops/send.mjs';
import { quoteSend } from '../ops/send-dry-run.mjs';
import { validateSendArgs } from './args.mjs';
import {
  renderDryRunHuman,
  renderDryRunJson,
  renderSendHuman,
  renderSendJson,
} from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('node:stream').Readable & { isTTY?: boolean }} Stdin */
/** @typedef {(text: string) => void} Sink */
/** @typedef {{ home: string, adapters: { solana: ChainAdapter, base: ChainAdapter }, cluster: Cluster, now: Date, stdin: Stdin }} Context */

/**
 * The `send` command, kept out of `dispatch` so its switch stays thin (§8.1).
 * A plain send with `--dry-run` takes the read-only quote path in
 * `send-dry-run.mjs`; every other send keeps the real mode logic.
 *
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
export async function runSend(parsed, context, stdout) {
  const args = validateSendArgs(parsed);
  if (args.kind === 'plain' && args.dryRun === true) {
    const quote = await quoteSend({
      home: context.home,
      adapters: context.adapters,
      now: context.now,
      cluster: context.cluster,
      network: args.network,
      asset: args.asset,
      to: args.to,
      amount: args.amount,
    });
    stdout(parsed.flags.json
      ? `${JSON.stringify(renderDryRunJson(quote))}\n`
      : renderDryRunHuman(quote));
    return 0;
  }
  const result = await send(args.kind === 'request'
    ? {
      home: context.home,
      adapters: context.adapters,
      now: context.now,
      cluster: context.cluster,
      request: args.id,
      network: args.network,
    }
    : {
      home: context.home,
      adapters: context.adapters,
      now: context.now,
      cluster: context.cluster,
      network: args.network,
      asset: args.asset,
      to: args.to,
      amount: args.amount,
    });
  stdout(parsed.flags.json ? `${JSON.stringify(renderSendJson(result))}\n` : renderSendHuman(result));
  return 0;
}
