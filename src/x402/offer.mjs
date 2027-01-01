import { OfferRefused } from '../shared/errors.mjs';
import { HEADER_MAX_BYTES, PAYMENT_REQUIRED, decodeHeader, pickHeader } from './headers.mjs';
import { isRecord } from './checks.mjs';
import { examineOffer } from './rules.mjs';

/**
 * @typedef {import('./networks.mjs').X402Network} X402Network
 * @typedef {import('../net/cluster.mjs').Cluster} Cluster
 * @typedef {import('./checks.mjs').AddressGrammar} AddressGrammar
 */

/**
 * One offer from the seller, kept whole: `accept` is what goes back into the
 * payment envelope, `units` is what the money guards are measured against.
 *
 * @typedef {object} Candidate
 * @property {Record<string, unknown>} accept
 * @property {string} caip2
 * @property {X402Network} row
 * @property {string} asset
 * @property {string} payTo
 * @property {bigint} units
 */

/**
 * The v2 challenge, as the seller sent it.
 *
 * @typedef {object} Challenge
 * @property {unknown} x402Version
 * @property {unknown[]} accepts
 * @property {Record<string, unknown> | undefined} resource
 */

/**
 * Read the offer out of a `402` answer. Only the header counts: a challenge that
 * arrives in a JSON body is v1, and reading it would be translating it.
 *
 * @param {number} status
 * @param {unknown} headers
 * @param {unknown} [_body] a body is never an offer
 * @returns {Challenge}
 */
export function readOffer(status, headers, _body) {
  if (status !== 402) throw refused('not-payment-required', 'the seller did not answer 402');
  const raw = pickChallengeHeader(headers);
  if (raw === null) throw refused('no-payment-required-header', 'the 402 carried no PAYMENT-REQUIRED header');
  if (raw.length > HEADER_MAX_BYTES) throw refused('header-too-large', 'the PAYMENT-REQUIRED header is too large');
  const decoded = decodeHeader(raw);
  if (decoded === null) throw refused('header-not-json-object', 'PAYMENT-REQUIRED is not base64 JSON');
  if (decoded.x402Version !== 2) throw refused('version-not-2', 'PAYMENT-REQUIRED is not x402 version 2');
  const accepts = Array.isArray(decoded.accepts) ? decoded.accepts : [];
  if (accepts.length === 0) throw refused('accepts-empty', 'the offer lists nothing payable');
  return {
    x402Version: 2,
    accepts,
    resource: isRecord(decoded.resource) ? decoded.resource : undefined,
  };
}

/**
 * Keep the offers this wallet can pay, in the seller's order, and say why each
 * other one was dropped. The reasons are tokens, never the offer's text.
 *
 * @param {unknown} declaration the seller's declaration, or junk that never was one
 * @param {object} args
 * @param {Cluster} args.cluster
 * @param {Record<string, AddressGrammar>} args.adapters keyed by network
 * @returns {{ candidates: Candidate[], why: string[] }}
 */
export function protocolAccepts(declaration, { cluster, adapters }) {
  const declared = isRecord(declaration) ? declaration.accepts : undefined;
  const list = Array.isArray(declared) ? declared : [];
  if (list.length === 0) return { candidates: [], why: ['accepts-empty'] };
  /** @type {Candidate[]} */
  const candidates = [];
  /** @type {string[]} */
  const why = [];
  for (const entry of list) {
    const reason = examineOffer(entry, { cluster, adapters });
    if (typeof reason === 'string') {
      if (!why.includes(reason)) why.push(reason);
      continue;
    }
    candidates.push(reason);
  }
  return { candidates, why };
}

/**
 * A refusal the caller can only mean one thing: this seller's offer is not one
 * this wallet pays. Nothing has been signed when it is thrown. The detail carries
 * the machine token, because the agent reading it acts on the reason, not the prose.
 *
 * @param {string} reason
 * @param {string} message
 * @param {Record<string, unknown>} [detail]
 * @returns {OfferRefused}
 */
function refused(reason, message, detail = {}) {
  return new OfferRefused(reason, `offer refused: ${message} (${reason})`, detail);
}

/**
 * The challenge header, whatever casing the seller used. An empty value is no
 * header at all.
 *
 * @param {unknown} headers
 * @returns {string | null}
 */
function pickChallengeHeader(headers) {
  if (headers === null || typeof headers !== 'object') return null;
  const found = pickHeader(headers, PAYMENT_REQUIRED);
  return found === '' ? null : found;
}
