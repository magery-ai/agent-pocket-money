import { UsageError } from './errors.mjs';

/**
 * The URL rules for a request that carries money (design: x402 §8). A wallet does
 * not negotiate over plaintext: on mainnet the offer it receives is a signature a
 * middleman could read, so `http:` is allowed only on the loopback interface and
 * only on a testnet wallet.
 *
 * @typedef {object} Endpoint
 * @property {string} url the canonical absolute form, what `intentHash` and the ledger use
 * @property {string} host
 * @property {boolean} secure
 */

/** The hosts a plaintext offer is trusted from: the two spellings of loopback. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * @param {unknown} text
 * @param {import('../net/cluster.mjs').Cluster} cluster
 * @returns {Endpoint}
 */
export function checkedEndpoint(text, cluster) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new UsageError('usage', 'usage: pay needs a url');
  }
  const url = parsed(text);
  if (url === null) throw new UsageError('usage', 'usage: the url is not a valid absolute url');
  if (url.username !== '' || url.password !== '') {
    throw new UsageError('usage', 'usage: the url must not carry credentials');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new UsageError('usage', `usage: the url must be https or http, not ${url.protocol.replace(':', '')}`);
  }
  const secure = url.protocol === 'https:';
  if (cluster === 'mainnet' && !secure) {
    throw new UsageError('usage', 'usage: http is only allowed on testnet or for localhost');
  }
  if (!secure && !LOCAL_HOSTS.has(url.hostname)) {
    throw new UsageError('usage', 'usage: http is only allowed on testnet or for localhost');
  }
  return { url: canonical(url), host: url.host, secure };
}

/**
 * The absolute form without a query or a fragment, for a ledger row and for the
 * resource line of an approval. Text that is not a url is returned as it came.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function canonical(text) {
  const url = text instanceof URL ? text : (typeof text === 'string' ? parsed(text, false) : null);
  return url ? stripQuery(url) : String(text ?? '');
}

/**
 * The host alone, for a message that says "the seller" without repeating a key:
 * a path can carry a token, a host cannot.
 *
 * @param {unknown} text
 * @returns {string}
 */
export function hostOf(text) {
  const url = typeof text === 'string' ? parsed(text, false) : null;
  return url ? url.host : 'unknown host';
}

/**
 * @param {unknown} text
 * @param {boolean} [strict]
 * @returns {URL | null}
 */
function parsed(text, strict = true) {
  /** @type {URL | null} */
  let url = null;
  try {
    url = new URL(String(text));
  } catch {
    url = null;
  }
  if (url !== null) return url;
  if (strict !== false) throw new UsageError('usage', 'usage: the url is not a valid absolute url');
  return null;
}

/**
 * The absolute form without a query: a key or token in a query string is not
 * something to write into a ledger row or an approval line.
 *
 * @param {URL} url
 * @returns {string}
 */
function stripQuery(url) {
  const copy = new URL(url.href);
  copy.search = '';
  copy.hash = '';
  return copy.href;
}
