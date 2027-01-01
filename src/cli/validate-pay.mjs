import { UsageError } from '../shared/errors.mjs';
import { checkedEndpoint } from '../shared/url.mjs';

/** @typedef {import('./flags.mjs').Flags} Flags */
/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../ops/pay-quote.mjs').PayTarget} PayTarget */
/** @typedef {{ kind: 'request', id: string }} RequestArgs */

/**
 * @typedef {(PayTarget & { kind: 'plain' }) | RequestArgs} PayArgs
 */

/**
 * `pay` takes one url, or `--request <id>` with no url and no body: the approval was given to a
 * method at an address, and a body arriving with it would be a question nobody approved (design:
 * x402 §9). `--body` requires `--method POST`, because a GET with a body is a different request
 * than the one that was priced. The endpoint is checked here so a bad url is exit `2` before any
 * file, key, or seller is touched.
 *
 * @param {Parsed} parsed @param {Cluster} cluster
 * @returns {PayArgs}
 */
export function validatePayArgs(parsed, cluster) {
  const { flags, positionals } = parsed;
  if (flags.request !== undefined) return requestArgs(flags, positionals);
  if (positionals.length === 0) {
    throw new UsageError('usage', 'usage: pay needs a url or --request <id>', { positionals });
  }
  if (positionals.length > 1) {
    throw new UsageError('usage', 'usage: pay takes one url', { count: positionals.length });
  }
  const method = methodOf(flags.method);
  const endpoint = checkedEndpoint(positionals[0], cluster);
  if (flags.body !== undefined && method !== 'POST') {
    throw new UsageError('usage', 'usage: --body requires --method POST', { flag: 'body' });
  }
  return {
    kind: 'plain',
    url: endpoint.url,
    host: endpoint.host,
    method,
    ...(flags.body === undefined ? {} : { body: /** @type {string} */ (flags.body) }),
  };
}

/**
 * @param {Flags} flags @param {string[]} positionals @returns {RequestArgs}
 */
function requestArgs(flags, positionals) {
  if (positionals.length > 0) {
    throw new UsageError('usage', 'usage: pay --request takes no url', { positionals });
  }
  for (const flag of /** @type {(keyof Flags)[]} */ (['method', 'body'])) {
    if (flags[flag] !== undefined) {
      throw new UsageError('usage', `usage: pay --request does not accept --${flag}`, { flag });
    }
  }
  return { kind: 'request', id: /** @type {string} */ (flags.request) };
}

/**
 * A method the seller can be asked with, uppercased: `--method post` means the same request and
 * a lowercase one must not silently become a second approval for the same endpoint.
 *
 * @param {string | undefined} value @returns {'GET' | 'POST'}
 */
function methodOf(value) {
  if (value === undefined) return 'GET';
  const upper = value.toUpperCase();
  if (upper === 'GET' || upper === 'POST') return upper;
  throw new UsageError('usage', `usage: --method must be GET or POST, not ${value}`, { method: value });
}
