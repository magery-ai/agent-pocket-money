import { amountOf, canonicalize, isRecord, usableMemo, usableTimeout } from './checks.mjs';
import { sameAsset, x402Asset } from './assets.mjs';
import { x402Network } from './networks.mjs';

/**
 * @typedef {import('./offer.mjs').Candidate} Candidate
 * @typedef {import('../net/cluster.mjs').Cluster} Cluster
 * @typedef {import('./checks.mjs').AddressGrammar} AddressGrammar
 */

/**
 * One offer, one verdict: a `Candidate` to consider, or the token naming the first
 * reason it cannot be paid here. The order of the checks is the order of
 * consequence — what the offer is, where it is, what it costs, who is paid, and
 * only then the details of how this client would build the payment (design: x402
 * §6). A reason is a token, never the seller's text: these strings reach an agent.
 *
 * @param {unknown} entry
 * @param {object} args
 * @param {Cluster} args.cluster
 * @param {Record<string, AddressGrammar>} args.adapters
 * @returns {Candidate | string}
 */
export function examineOffer(entry, { cluster, adapters }) {
  if (!isRecord(entry)) return 'accept-not-object';
  const caip2 = typeof entry.network === 'string' ? entry.network : '';
  const row = x402Network(caip2);
  const asset = x402Asset(caip2);
  if (entry.scheme !== 'exact') return 'scheme-not-exact';
  if (!row || !asset) return 'unknown-network';
  if (row.cluster !== cluster) return 'cluster-mismatch';
  if (!sameAsset(caip2, entry.asset)) return 'asset-not-usdc';
  const units = amountOf(entry.amount);
  if (units === 'format') return 'amount-not-integer';
  if (units === 'zero') return 'amount-zero';
  const payTo = canonicalize(entry.payTo, row, adapters);
  if (payTo === null) return 'payto-invalid';
  if (!usableTimeout(entry.maxTimeoutSeconds)) return 'timeout-out-of-range';
  if (entry.extra !== undefined && !isRecord(entry.extra)) return 'extra-not-record';
  const extra = isRecord(entry.extra) ? entry.extra : {};
  const reason = row.family === 'evm' ? evmVerdict(asset, extra) : svmVerdict(extra, adapters, row);
  if (reason !== null) return reason;
  return { accept: entry, caip2, row, asset: asset.asset, payTo, units };
}

/**
 * EVM: APM signs EIP-3009 against the domain in its own table. A seller advertising
 * a name or version is advertising the contract it expects to be paid under, and if
 * that is not the one in the table then the signature APM would produce is one the
 * seller's own contract rejects — so both fields are required to match.
 *
 * @param {import('./assets.mjs').X402Asset} asset
 * @param {Record<string, unknown>} extra
 * @returns {string | null}
 */
function evmVerdict(asset, extra) {
  const domain = asset.domain;
  if (!domain) return 'domain-mismatch';
  if (extra.name !== domain.name || extra.version !== domain.version) return 'domain-mismatch';
  if (extra.assetTransferMethod !== undefined && extra.assetTransferMethod !== 'eip3009') {
    return 'transfer-method-not-eip3009';
  }
  return null;
}

/**
 * SVM: who pays the fee, which message format, and what the seller wants on chain.
 * A sponsor this wallet has not been told about is not a payment this wallet can
 * build, and an ATA the seller wants created is a second transaction it does not
 * sign here.
 *
 * @param {Record<string, unknown>} extra
 * @param {Record<string, AddressGrammar>} adapters
 * @param {import('./networks.mjs').X402Network} row
 * @returns {string | null}
 */
function svmVerdict(extra, adapters, row) {
  if (canonicalize(extra.feePayer, row, adapters) === null) return 'fee-payer-missing';
  if (!buildsVersion0(extra.transactionVersions)) return 'transaction-version-unsupported';
  if (extra.ataCreationRequired !== undefined && extra.ataCreationRequired !== false) {
    return 'ata-creation-required';
  }
  if (extra.splits !== undefined) return 'splits-unsupported';
  if (extra.memo !== undefined && !usableMemo(extra.memo)) return 'memo-too-long';
  return null;
}

/**
 * Version 0 is the message this client builds. A list that omits it, or that is not
 * a list, is an offer for a format APM does not sign.
 *
 * @param {unknown} versions
 * @returns {boolean}
 */
function buildsVersion0(versions) {
  if (versions === undefined) return true;
  if (!Array.isArray(versions) || versions.length === 0) return false;
  return versions.some((version) => version === 0);
}
