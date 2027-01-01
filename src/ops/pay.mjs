import { readRows } from '../ledger/append.mjs';
import { knownPayees } from '../ledger/fold.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { ApprovalRequired, UsageError } from '../shared/errors.mjs';
import { checkedEndpoint } from '../shared/url.mjs';
import { executePay } from './pay-execute.mjs';
import { quotePay } from './pay-quote.mjs';
import { requestPay } from './pay-request.mjs';
import { requestView } from './pay-result.mjs';

/** @typedef {import('./pay-quote.mjs').PayQuote} PayQuote */
/** @typedef {import('./pay-quote.mjs').PayTarget} PayTarget */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../net/solana/rpc.mjs').LatestBlockhash} LatestBlockhash */
/** @typedef {import('../policy/load.mjs').PolicyMode} PolicyMode */
/** @typedef {import('../x402/http.mjs').FetchLike} FetchLike */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */

/**
 * @typedef {object} PayArgs
 * @property {string} home
 * @property {Cluster} cluster
 * @property {Adapters} adapters
 * @property {FetchLike} fetchImpl
 * @property {Date} [now]
 * @property {string} [url]
 * @property {'GET' | 'POST'} [method]
 * @property {string} [body]
 * @property {string} [request] an approved request to execute
 * @property {(() => Promise<LatestBlockhash>) | undefined} [getBlockhash]
 */

/**
 * `pay` (design: x402 §7): validate the endpoint, load the policy, probe once, select the
 * offer, run the guards, and only then let the mode decide. `confirm`, and `allowlist` facing
 * a payee the ledger does not know, create one request and stop at exit `11`; `auto`, and
 * `allowlist` for a payee it does, pay. The order is the point — a mode never changes what the
 * probe proved about the money.
 *
 * @param {PayArgs} args
 * @returns {Promise<import('../cli/render/pay.mjs').PayView>}
 */
export async function pay(args) {
  const { home, cluster, adapters, fetchImpl, now = new Date() } = args;
  if (args.request !== undefined) {
    return executePay({ home, cluster, adapters, fetchImpl, now, id: args.request, getBlockhash: args.getBlockhash });
  }
  const policy = loadPolicy(home);
  const target = targetFor(args, cluster);
  const quote = await quotePay({ home, policy, target, cluster, adapters, now, fetchImpl });
  if (paysOnItsOwn(policy.mode, home, cluster, quote)) {
    return executePay({
      home, cluster, adapters, fetchImpl, now, target, quote, getBlockhash: args.getBlockhash,
    });
  }
  const { pending, status } = await requestPay({ home, quote, cluster, adapters, now });
  if (status === 'already-approved') {
    return executePay({
      home, cluster, adapters, fetchImpl, now, id: pending.id, target, quote,
      getBlockhash: args.getBlockhash,
    });
  }
  const view = requestView(pending, quote, cluster, status);
  throw new ApprovalRequired('approval-required', needsHuman(view), { id: pending.id, result: view });
}

/**
 * The endpoint, in the only form this tool consents to: canonical, no credentials, and https
 * unless it is loopback on a testnet wallet (design: x402 §8). A body arrives with a POST and
 * is never part of what the approval covers.
 *
 * @param {PayArgs} args @param {Cluster} cluster @returns {PayTarget}
 */
function targetFor(args, cluster) {
  if (args.url === undefined) throw new UsageError('usage', 'usage: pay needs a url or a request');
  const endpoint = checkedEndpoint(args.url, cluster);
  const method = args.method ?? 'GET';
  return {
    url: endpoint.url,
    host: endpoint.host,
    method,
    ...(args.body !== undefined && method === 'POST' ? { body: args.body } : {}),
  };
}

/**
 * Whether a plain pay spends without asking a human. `auto` always does; `allowlist` only for a
 * payee this cluster and network already has a resolved, non-failed payment row for — a row from
 * either command counts, because an `x402` row is a payee the wallet has really paid; `confirm`
 * never.
 *
 * @param {PolicyMode} mode @param {string} home @param {Cluster} cluster @param {PayQuote} quote
 * @returns {boolean}
 */
function paysOnItsOwn(mode, home, cluster, quote) {
  if (mode === 'auto') return true;
  if (mode !== 'allowlist') return false;
  const network = quote.candidate.row.network;
  return knownPayees(readRows(home), cluster, network).has(quote.candidate.payTo);
}

/**
 * @param {import('../cli/render/pay.mjs').PayView} view @returns {string}
 */
function needsHuman(view) {
  return `approval-required: request ${view.requestId} for ${view.amount} ${view.asset} at `
    + `${view.host} needs a human; run: agent-pocket-money approve ${view.requestId}`;
}
