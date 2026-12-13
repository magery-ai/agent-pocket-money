import { PolicyDenied } from '../shared/errors.mjs';

/** @typedef {{ maxPerSend: bigint, maxPerDay: bigint }} Limits */

/**
 * The two policy guards, in order: per-send, then daily. Pure and chain-free,
 * so a dry-run quote can refuse before any network call. Shared with
 * `checkGuards` so the messages never drift (design §11.1).
 *
 * @param {{
 *   policy: Record<string, unknown>,
 *   policyPath: string,
 *   network: string,
 *   asset: string,
 *   amount: bigint,
 *   spentToday: bigint,
 * }} input
 * @returns {void}
 */
export function checkLimits(input) {
  const { policy, policyPath, network, asset, amount, spentToday } = input;
  const limits = limitsAt(policy, network, asset);

  if (amount > limits.maxPerSend) {
    throw policyDenial(policyPath, network, asset, 'maxPerSend', {
      amount: units(amount), limit: units(limits.maxPerSend),
    });
  }

  const total = spentToday + amount;
  if (total > limits.maxPerDay) {
    throw policyDenial(policyPath, network, asset, 'maxPerDay', {
      amount: units(amount),
      spentToday: units(spentToday),
      total: units(total),
      limit: units(limits.maxPerDay),
    });
  }
}

/**
 * @param {bigint} value
 * @returns {string}
 */
export function units(value) {
  return value.toString();
}

/**
 * @param {Record<string, unknown>} policy
 * @param {string} network
 * @param {string} asset
 * @returns {Limits}
 */
function limitsAt(policy, network, asset) {
  const networks = /** @type {Record<string, Record<string, Limits>>} */ (policy);
  return networks[network][asset];
}

/**
 * A denial names the policy path and the exact key that blocked it (§8.1).
 *
 * @param {string} policyPath
 * @param {string} network
 * @param {string} asset
 * @param {'maxPerSend' | 'maxPerDay'} field
 * @param {Record<string, string>} extra
 * @returns {PolicyDenied}
 */
function policyDenial(policyPath, network, asset, field, extra) {
  const key = `${network}.${asset}.${field}`;
  const reason = field === 'maxPerSend' ? 'per-send-limit' : 'daily-limit';
  const what = field === 'maxPerSend' ? 'per-send limit' : 'daily limit';
  return new PolicyDenied(
    reason,
    `denied: amount exceeds the ${what} (policy: ${policyPath} key: ${key})`,
    { policy: policyPath, key, ...extra },
  );
}
