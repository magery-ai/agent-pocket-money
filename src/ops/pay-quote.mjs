import { ASSETS } from '../ledger/validate.mjs';
import { formatAmount } from '../shared/amount.mjs';
import { InternalError, OfferRefused } from '../shared/errors.mjs';
import { guardQuote } from './pay-guard.mjs';
import { X402_ASSET } from '../x402/assets.mjs';
import { httpRequest, probeTimeoutMs } from '../x402/http.mjs';
import { protocolAccepts, readOffer } from '../x402/offer.mjs';
import { readAddress } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').Asset} Asset */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../policy/load.mjs').Policy} Policy */
/** @typedef {import('../x402/http.mjs').FetchLike} FetchLike */
/** @typedef {import('../x402/offer.mjs').Candidate} Candidate */
/** @typedef {import('../x402/offer.mjs').Challenge} Challenge */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */

/**
 * The endpoint one pay run asks for. `url` is canonical, so what the human consents to is exactly
 * what goes on the wire; the body is not part of the intent (design: x402 §9).
 *
 * @typedef {object} PayTarget
 * @property {string} url
 * @property {string} host
 * @property {'GET' | 'POST'} method
 * @property {string} [body]
 */

/**
 * What one probe proved: an offer this wallet can pay, the guards it passed, and the wallet it
 * would pay from. A quote promises the price fits the policy, not that the seller still asks it.
 *
 * @typedef {object} PayQuote
 * @property {PayTarget} target
 * @property {Candidate} candidate
 * @property {Policy} policy
 * @property {Asset} usdc
 * @property {Asset} native
 * @property {string} address
 * @property {string} amount canonical decimal USDC
 * @property {Record<string, unknown> | undefined} resource the seller's own `resource`
 */

/** A wallet, not a browser: both requests say what they are (design: x402 §7). */
export const USER_AGENT = 'agent-pocket-money';

/**
 * Probe, select, guard: one unpaid request, the first offer this wallet can pay, and `send`'s
 * three money guards with a zero fee (design: x402 §7). A refusal here is exit `14` and nothing
 * was signed; a seller that cannot be reached stays the transport error the fetch reported.
 * The guard is `pay-guard.mjs`, shared with the spend path, which runs it a second time under
 * the state lock: a quote is a promise about the policy at the moment it was read.
 *
 * @param {{ home: string, policy: Policy, target: PayTarget, cluster: Cluster,
 *   adapters: Adapters, now: Date, fetchImpl: FetchLike }} args
 * @returns {Promise<PayQuote>}
 */
export async function quotePay({ home, policy, target, cluster, adapters, now, fetchImpl }) {
  const challenge = await probe(target, fetchImpl);
  const { candidates, why } = protocolAccepts(challenge, { cluster, adapters });
  if (candidates.length === 0) throw notPayable(target.host, why);
  const candidate = candidates[0];
  const adapter = adapters[candidate.row.network];
  const usdc = assetOf(adapter, X402_ASSET, candidate.row.network);
  const native = assetOf(adapter, ASSETS[candidate.row.network][0], candidate.row.network);
  const quote = /** @type {PayQuote} */ ({
    target, candidate, policy, usdc, native,
    address: readAddress(home, cluster, candidate.row.network, adapter),
    amount: formatAmount(candidate.units, usdc.decimals),
    resource: challenge.resource,
  });
  await guardQuote({ home, policy, quote, cluster, adapters, now });
  return quote;
}

/**
 * The unpaid request that asks to be paid. A redirect is refused rather than followed: a redirect
 * can change the seller, and this is the answer that carries the offer.
 *
 * @param {PayTarget} target @param {FetchLike} fetchImpl @returns {Promise<Challenge>}
 */
async function probe(target, fetchImpl) {
  const answer = await httpRequest({
    url: target.url, method: target.method, body: target.body,
    headers: { 'user-agent': USER_AGENT }, fetchImpl, timeoutMs: probeTimeoutMs(),
  });
  if (answer.redirected) {
    throw new OfferRefused('redirect', `offer refused: ${target.host} redirected instead of pricing`, {
      host: target.host, location: answer.location ?? undefined,
    });
  }
  return readOffer(answer.status, answer.headers, answer.bodyText);
}

/**
 * @param {ChainAdapter} adapter @param {string} symbol @param {string} network @returns {Asset}
 */
function assetOf(adapter, symbol, network) {
  const found = adapter.assets().find((asset) => asset.symbol === symbol);
  if (found !== undefined) return found;
  throw new InternalError('internal', `error: the ${network} adapter has no ${symbol} asset`, {
    network, asset: symbol,
  });
}

/**
 * The one refusal that names every reason, so an agent can tell a wrong network from a wrong
 * price without reading the seller's offer. Reasons are tokens, never the seller's text.
 *
 * @param {string} host @param {string[]} why @returns {OfferRefused}
 */
function notPayable(host, why) {
  return new OfferRefused(
    'no-payable-offer',
    `offer refused: nothing ${host} offers is payable here (${why.join(', ')})`,
    { host, reasons: why },
  );
}
