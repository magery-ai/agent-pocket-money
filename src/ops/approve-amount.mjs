import { spentToday } from '../ledger/fold.mjs';
import { pendingKind } from '../ledger/pending.mjs';
import { formatAmount, normalizeAmount, parseAmount } from '../shared/amount.mjs';
import { UsageError } from '../shared/errors.mjs';

/** @typedef {import('../cli/render/approve.mjs').ApproveView} ApproveView */
/** @typedef {import('../ledger/fold.mjs').ByAsset} ByAsset */
/** @typedef {import('../ledger/pending.mjs').PendingRequest} PendingRequest */
/** @typedef {import('../ledger/fold.mjs').TermsRow} TermsRow */
/** @typedef {import('../policy/load.mjs').AssetLimits} AssetLimits */
/** @typedef {import('../policy/load.mjs').Policy} Policy */

/** Base-unit decimals per asset; USDC has the same scale on both networks. */
/** @type {Record<string, number>} */
const DECIMALS = { SOL: 9, ETH: 18, USDC: 6 };

/**
 * The terminal half of `approve`: build the §8.1 view, ask for the amount, and
 * accept only the exact normalized value. A mismatch throws before anything is
 * written. `--code` skips this module entirely.
 *
 * @param {{ row: PendingRequest, prompt?: (view: ApproveView) => Promise<string>, policy: Policy, byAsset: ByAsset, openRows: TermsRow[] }} args
 * @returns {Promise<void>}
 */
export async function confirmAmount({ row, prompt, policy, byAsset, openRows }) {
  const decimals = DECIMALS[row.asset];
  const remaining = remainingOf(limitsFor(policy, row.network, row.asset).maxPerDay, byAsset, row.network, row.asset);

  const view = {
    id: row.id,
    cluster: row.cluster,
    network: row.network,
    asset: row.asset,
    to: row.to,
    amount: row.amount,
    remainingToday: formatAmount(remaining, decimals),
    expiresAt: row.expiresAt,
    notes: notesFor(openRows, row.cluster, row.network, row.asset, decimals),
    ...(pendingKind(row) === 'x402' ? { url: row.url, method: row.method } : {}),
  };
  const typed = (await ask(prompt, view)).trim();
  if (!matches(normalizeOrNull(typed, decimals), row.amount)) throw mismatch(row.id);
}

/**
 * The amount prompt is only built for the terminal path; `--code` never
 * reaches this helper. Missing prompt here is a caller bug, not user input.
 *
 * @param {((view: ApproveView) => Promise<string>) | undefined} prompt
 * @param {ApproveView} view
 * @returns {Promise<string>}
 */
async function ask(prompt, view) {
  if (prompt === undefined) throw new UsageError('usage', 'usage: approve needs a terminal or --code', {});
  return prompt(view);
}

/**
 * One §8.1 note per open terms row on the request's own network and asset, in fold
 * order. A send points at `status`, which can resolve it; an x402 payment names the
 * instant its window ends, because no chain lookup will ever answer for it — and
 * past that instant its amount keeps counting against the day with no note, because
 * the row is no longer open. Rows elsewhere do not change the printed remaining
 * limit, so they would mislead.
 *
 * @param {TermsRow[]} openRows
 * @param {string} cluster
 * @param {string} network
 * @param {string} asset
 * @param {number} decimals
 * @returns {string[]}
 */
function notesFor(openRows, cluster, network, asset, decimals) {
  return openRows
    .filter((row) => row.network === network && row.asset === asset && row.cluster === cluster)
    .map((row) => {
      const amount = formatAmount(parseAmount(row.amount, decimals), decimals);
      if (row.type === 'x402') {
        return `note: 1 unresolved x402 payment holds ${amount} of today's limit; expires ${row.validBefore}`;
      }
      return `note: 1 unresolved send holds ${amount} of today's limit; run \`status ${row.hash}\``;
    });
}

/**
 * Canonical typed amount, or `null` when it is not a valid decimal. `approve`
 * compares canonical forms, so `1.2500` approves `1.25`.
 *
 * @param {string} typed
 * @param {number} decimals
 * @returns {string | null}
 */
function normalizeOrNull(typed, decimals) {
  try {
    return normalizeAmount(typed, decimals);
  } catch (error) {
    if (error instanceof UsageError) return null;
    throw error;
  }
}

/** @param {string | null} normalized @param {string} amount @returns {boolean} */
function matches(normalized, amount) {
  return normalized !== null && normalized === amount;
}

/** @param {string} id @returns {UsageError} */
function mismatch(id) {
  return new UsageError(
    'usage',
    `usage: typed amount does not match request ${id}; nothing was approved`,
    { id },
  );
}

/**
 * @param {bigint} maxPerDay
 * @param {ByAsset} byAsset
 * @param {string} network
 * @param {string} asset
 * @returns {bigint}
 */
function remainingOf(maxPerDay, byAsset, network, asset) {
  const left = maxPerDay - spentToday(byAsset, network, asset);
  return left > 0n ? left : 0n;
}

/**
 * The policy loader promises all four assets; indexing through a record keeps
 * the per-network asset union out of TypeScript's way.
 *
 * @param {Policy} policy
 * @param {'solana' | 'base'} network
 * @param {string} asset
 * @returns {AssetLimits}
 */
function limitsFor(policy, network, asset) {
  const assets = /** @type {Record<string, AssetLimits>} */ (
    /** @type {unknown} */ (policy[network])
  );
  return assets[asset];
}
