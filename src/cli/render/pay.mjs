import { openBlock, requestBlock } from './pay-blocks.mjs';
import { resultObject } from './error.mjs';
import { clusterLabel, padAmount } from './format.mjs';

/**
 * @typedef {object} PayView
 * @property {'confirm' | 'allowlist' | 'auto'} mode
 * @property {string} cluster
 * @property {string} network
 * @property {string} asset
 * @property {string} to
 * @property {string} amount
 * @property {string} host
 * @property {string} url
 * @property {string | null} requestId
 * @property {string | null} hash
 * @property {'settled' | 'failed' | 'unknown' | null} outcome
 * @property {string | null} validBefore
 * @property {number | null} httpStatus
 * @property {string | null} body
 * @property {boolean} truncated
 * @property {'paid' | 'new' | 'reused'} status
 * @property {'GET' | 'POST'} [method]
 * @property {string} [fee]
 * @property {string} [feeAsset]
 * @property {string} [expiresAt]
 * @property {string} [code]
 * @property {unknown} [error]
 */

/**
 * A paid request is a receipt and then the body verbatim; an unpaid one is the terms with the
 * human's next command. The branch is the view's own status, never the policy mode, because
 * `allowlist` produces both kinds (design: x402 §8).
 *
 * @param {PayView} view
 * @returns {string}
 */
export function renderPayHuman(view) {
  if (view.status !== 'paid') return requestBlock(view);
  if (view.outcome === 'settled') return `${receipt(view)}\n\n${bodyText(view)}`;
  return openBlock(view);
}

/**
 * The §8.1 pay object. `body` is absent until something was paid, because a request that was
 * never sent has no answer; the rest stay null when their thing has not happened.
 *
 * @param {PayView} view
 * @returns {Record<string, unknown>}
 */
export function renderPayJson(view) {
  /** @type {Record<string, unknown>} */
  const object = {
    mode: view.mode,
    cluster: view.cluster,
    network: view.network,
    asset: view.asset,
    to: view.to,
    amount: view.amount,
    host: view.host,
    url: view.url,
    requestId: view.requestId,
    hash: view.hash,
    outcome: view.outcome,
    validBefore: view.validBefore,
    httpStatus: view.httpStatus,
  };
  if (view.status === 'paid') object.body = view.body;
  object.truncated = view.truncated;
  if (view.expiresAt !== undefined) object.expiresAt = view.expiresAt;
  if (view.code !== undefined) object.code = view.code;
  return resultObject(object, view.error);
}

/**
 * The four-line receipt: what was paid, where the money landed, what the seller answered, what
 * was asked for. The label beside the network is what a human reads as the chain.
 *
 * @param {PayView} view
 * @returns {string}
 */
function receipt(view) {
  return [
    `paid: ${padAmount(view.amount)} ${view.asset} to ${view.to} on ${view.network} `
      + `(${clusterLabel(view.cluster, view.network)})`,
    `tx: ${view.hash}`,
    `http: ${view.httpStatus}`,
    `url: ${view.url}`,
  ].join('\n');
}

/**
 * The seller's words, unchanged, with a marker on the line after them if they were cut — the
 * bytes cannot show where they stopped.
 *
 * @param {PayView} view
 * @returns {string}
 */
function bodyText(view) {
  const body = view.body ?? '';
  const text = body.endsWith('\n') ? body : `${body}\n`;
  return view.truncated ? `${text}(truncated at 1 MiB)\n` : text;
}
