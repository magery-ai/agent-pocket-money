import { isCluster } from '../net/cluster.mjs';
import { ApprovalUnusable } from '../shared/errors.mjs';
import { isUlid } from '../shared/id.mjs';
import { intentHash } from '../shared/json.mjs';
import { canonical, hostOf } from '../shared/url.mjs';

/** @typedef {'solana' | 'base'} Network @typedef {'SOL' | 'ETH' | 'USDC'} Asset */
/** @typedef {'allowlist' | 'auto' | 'confirm'} PolicyMode @typedef {'send' | 'x402'} PendingKind */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */

/**
 * The terms an approval is given for. `resource` is what makes an x402 intent its own
 * (design: x402 §9); a send never has one, so every older hash stays valid.
 *
 * @typedef {object} PendingIntent
 * @property {Cluster} cluster
 * @property {Network} network
 * @property {Asset} asset
 * @property {string} to
 * @property {string} amount
 * @property {string} [resource]
 */
/**
 * The endpoint half of an x402 request: what `pay` will ask, and from whom. Beside it
 * `feeEstimate` is `'0'`, because the seller pays for the redemption.
 *
 * @typedef {object} X402Request
 * @property {'x402'} kind
 * @property {string} host
 * @property {string} url
 * @property {'GET' | 'POST'} method
 */
/** @typedef {{ v: 1, id: string, createdAt: string, expiresAt: string, cluster: Cluster, network: Network,
 * asset: Asset, to: string, amount: string, feeEstimate: string, feeAsset: Asset, policyMode: PolicyMode,
 * intentHash: string, code: string, approvedAt?: string, kind?: PendingKind, host?: string,
 * url?: string, method?: string }} PendingRequest */
/** @typedef {Omit<PendingRequest, 'cluster' | 'kind'> & { cluster?: Cluster, kind?: PendingKind }} PendingFile */

const HASH = /^[0-9a-f]{64}$/;
const CODE = /^[0-9A-HJKMNP-TV-Z]{6}$/;

/**
 * The file's `intentHash`: the four terms, plus the resource line when the request names
 * an endpoint — derived from its method and url, so no file carries a stray one.
 *
 * @param {PendingIntent} intent
 * @param {X402Request | undefined} request
 * @returns {string}
 */
export function pendingFileHash(intent, request) {
  return intentHash({ ...intent, resource: request === undefined ? undefined : resourceOf(request) });
}

/**
 * The resource of an x402 request, `<METHOD> <canonical url>`. The body is not part of it,
 * so one approval covers the same question (design: x402 §9).
 *
 * @param {{ url: string, method: string }} request
 * @returns {string}
 */
function resourceOf(request) {
  return `${request.method} ${request.url}`;
}

/**
 * Which flow a request belongs to. Absent is a send — every file from before x402 is one,
 * and no command gets to guess it from the asset.
 *
 * @param {PendingRequest | PendingFile} row
 * @returns {PendingKind}
 */
export function pendingKind(row) {
  return row.kind === 'x402' ? 'x402' : 'send';
}

/**
 * One pending file, in full. A file that fails this is inert — `readPending` refuses it
 * and `listPending` drops it — so no command can act on terms nobody consented to.
 *
 * @param {unknown} value
 * @param {string} id
 * @returns {asserts value is PendingFile}
 */
export function assertPending(value, id) {
  if (!isRecord(value)) throw unusable(id, 'shape');
  if (value.v !== 1 || !isUlid(value.id) || value.id !== id) throw unusable(id, 'id');
  if (!isTime(value.createdAt) || !isTime(value.expiresAt)) throw unusable(id, 'time');
  if (value.cluster !== undefined && !isCluster(value.cluster)) throw unusable(id, 'cluster');
  if (!isNetwork(value.network) || !isAsset(value.asset) || !isAsset(value.feeAsset)) {
    throw unusable(id, 'asset');
  }
  if (!isText(value.to) || !isText(value.amount) || !isText(value.feeEstimate)) {
    throw unusable(id, 'terms');
  }
  if (!isMode(value.policyMode)) throw unusable(id, 'mode');
  if (typeof value.intentHash !== 'string' || !HASH.test(value.intentHash)) throw unusable(id, 'hash');
  if (typeof value.code !== 'string' || !CODE.test(value.code)) throw unusable(id, 'code');
  if (value.approvedAt !== undefined && !isTime(value.approvedAt)) throw unusable(id, 'approvedAt');
  assertKind(value, id);
}

/**
 * `kind` is the only field allowed to be missing — every file from before this release is
 * a send — and then the kind and the endpoint fields have to agree. An x402 request names
 * its endpoint in one shape only: a canonical http(s) url, the url's own host, and a
 * method `pay` can send.
 *
 * @param {Record<string, unknown>} value
 * @param {string} id
 * @returns {void}
 */
function assertKind(value, id) {
  const endpoint = value.url !== undefined || value.host !== undefined || value.method !== undefined;
  if (value.kind === undefined) {
    if (endpoint) throw unusable(id, 'kind');
    return;
  }
  if (value.kind !== 'send' && value.kind !== 'x402') throw unusable(id, 'kind');
  if (value.kind === 'send') {
    if (endpoint) throw unusable(id, 'terms');
    return;
  }
  if (!isText(value.url) || !isText(value.host) || !isMethod(value.method)) throw unusable(id, 'terms');
  if (!/^https?:\/\//.test(value.url)) throw unusable(id, 'terms');
  if (hostOf(value.url) !== value.host || canonical(value.url) !== value.url) throw unusable(id, 'terms');
}

/** @param {string} id @param {string} cause @returns {ApprovalUnusable} */
export function unusable(id, cause) {
  const message = `unusable: approval request "${id}" is unknown, expired, or malformed`;
  return new ApprovalUnusable('approval-unusable', message, { id, cause });
}

/** @param {unknown} value @returns {value is 'GET' | 'POST'} */
function isMethod(value) { return value === 'GET' || value === 'POST'; }
/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) { return typeof value === 'object' && value !== null && !Array.isArray(value); }
/** @param {unknown} value @returns {value is Network} */
function isNetwork(value) { return value === 'solana' || value === 'base'; }
/** @param {unknown} value @returns {value is Asset} */
function isAsset(value) { return value === 'SOL' || value === 'ETH' || value === 'USDC'; }
/** @param {unknown} value @returns {value is PolicyMode} */
function isMode(value) { return value === 'allowlist' || value === 'auto' || value === 'confirm'; }
/** @param {unknown} value @returns {value is string} */
function isText(value) { return typeof value === 'string' && value.length > 0; }
/** @param {unknown} value @returns {value is string} */
function isTime(value) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return false;
  return new Date(value).toISOString() === value;
}
