import { readRows } from '../ledger/append.mjs';
import { fold, spentToday } from '../ledger/fold.mjs';
import { withLock } from '../ledger/lock.mjs';
import { approvePending, deletePending, isExpired, listPending, openPending } from '../ledger/pending.mjs';
import { loadPolicy } from '../policy/load.mjs';
import { formatAmount, normalizeAmount, parseAmount } from '../shared/amount.mjs';
import { UsageError } from '../shared/errors.mjs';

/** @typedef {import('../ledger/schema.mjs').SignedRow} SignedRow */
/** @typedef {import('../policy/load.mjs').AssetLimits} AssetLimits */
/** @typedef {import('../cli/render/approve.mjs').ApproveView} ApproveView */

/** Base-unit decimals per asset; USDC has the same scale on both networks. */
/** @type {Record<string, number>} */
const DECIMALS = { SOL: 9, ETH: 18, USDC: 6 };

/**
 * Approve one pending request (§11.2). The lock is taken first; expired files
 * are unlinked lazily under it, then the target is opened, the policy and
 * ledger are read for today's remaining limit, and the human is asked to type
 * the normalized amount. A mismatch writes nothing. This op never signs,
 * resolves no chain truth, reads no key, and touches no network.
 *
 * @param {{ home: string, id: string, prompt: (view: ApproveView) => Promise<string>, now?: Date }} args
 * @returns {Promise<{ id: string, approved: true }>}
 */
export async function approveRequest({ home, id, prompt, now = new Date() }) {
  return withLock(home, async () => {
    unlinkExpired(home, now);
    const row = openPending(home, id, now);
    const policy = loadPolicy(home);
    const { byAsset, openRows } = fold(readRows(home), now);
    const decimals = DECIMALS[row.asset];
    const remaining = remainingOf(limitsFor(policy, row.network, row.asset).maxPerDay, byAsset, row.network, row.asset);

    const view = {
      id: row.id,
      network: row.network,
      asset: row.asset,
      to: row.to,
      amount: row.amount,
      remainingToday: formatAmount(remaining, decimals),
      expiresAt: row.expiresAt,
      notes: notesFor(openRows, row.network, row.asset, decimals),
    };
    const typed = (await prompt(view)).trim();
    if (!matches(normalizeOrNull(typed, decimals), row.amount)) throw mismatch(row.id);

    approvePending(home, row.id, now);
    return { id: row.id, approved: /** @type {true} */ (true) };
  });
}

/**
 * Every expired request is inert; unlinking it here is the lazy deletion the
 * design promises. Only expired files are removed, never a live request.
 *
 * @param {string} home
 * @param {Date} now
 * @returns {void}
 */
function unlinkExpired(home, now) {
  for (const row of listPending(home)) {
    if (isExpired(row, now)) deletePending(home, row.id);
  }
}

/**
 * One §8.1 note per open `signed` row on the request's own network and asset,
 * in fold order. Rows elsewhere do not change the printed remaining limit, so
 * they would only mislead.
 *
 * @param {SignedRow[]} openRows
 * @param {string} network
 * @param {string} asset
 * @param {number} decimals
 * @returns {string[]}
 */
function notesFor(openRows, network, asset, decimals) {
  return openRows
    .filter((row) => row.network === network && row.asset === asset)
    .map((row) => {
      const amount = formatAmount(parseAmount(row.amount, decimals), decimals);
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
 * @param {import('../ledger/fold.mjs').ByAsset} byAsset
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
 * @param {import('../policy/load.mjs').Policy} policy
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
