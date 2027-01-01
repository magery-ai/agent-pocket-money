import { pay } from '../ops/pay.mjs';
import { validatePayArgs } from './args.mjs';
import { renderPayHuman, renderPayJson } from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../net/solana/rpc.mjs').LatestBlockhash} LatestBlockhash */
/** @typedef {import('../x402/http.mjs').FetchLike} FetchLike */
/** @typedef {(text: string) => void} Sink */
/** @typedef {{ home: string, adapters: { solana: ChainAdapter, base: ChainAdapter }, cluster: Cluster, now: Date }} Context */

/**
 * What a caller must be able to inject for `pay` to run offline: the seller's transport,
 * and the blockhash a Solana payment is built on. Both stay optional, because the binary
 * has a `fetch` and a chain of its own.
 *
 * @typedef {object} PayIo
 * @property {FetchLike} [fetchImpl]
 * @property {(() => Promise<LatestBlockhash>)} [getBlockhash]
 */

/**
 * The `pay` command, kept out of `dispatch` so its switch stays thin (§8.1). Arg validation
 * happens before any file is touched, and the seller is reached only through the injected
 * fetch, so one seam makes the whole command testable offline.
 *
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @param {PayIo} io
 * @returns {Promise<number>}
 */
export async function runPay(parsed, context, stdout, io) {
  const args = validatePayArgs(parsed, context.cluster);
  const result = await pay({
    home: context.home,
    adapters: context.adapters,
    cluster: context.cluster,
    now: context.now,
    fetchImpl: io.fetchImpl ?? /** @type {FetchLike} */ (globalThis.fetch),
    getBlockhash: io.getBlockhash,
    ...(args.kind === 'plain' ? { url: args.url, method: args.method } : { request: args.id }),
    ...(args.kind === 'plain' && args.body !== undefined ? { body: args.body } : {}),
  });
  stdout(parsed.flags.json ? `${JSON.stringify(renderPayJson(result))}\n` : renderPayHuman(result));
  return 0;
}
