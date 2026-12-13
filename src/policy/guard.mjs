import { InsufficientFunds, PolicyDenied } from '../shared/errors.mjs';

/** @typedef {{ maxPerSend: bigint, maxPerDay: bigint }} Limits */

/** The native asset that pays the fee on each network. */
/** @type {Record<string, string>} */
const NATIVE_ASSET = { solana: 'SOL', base: 'ETH' };

/**
 * The three money guards, in order: per-send, daily, then funds. Equal to a
 * limit is allowed; the fee is never part of the daily budget. Pure: no I/O,
 * no clock, no network (design §11.1).
 *
 * @param {{
 *   policy: Record<string, unknown>,
 *   policyPath: string,
 *   network: string,
 *   asset: string,
 *   amount: bigint,
 *   fee: bigint,
 *   isNative: boolean,
 *   nativeBalance: bigint,
 *   tokenBalance: bigint,
 *   spentToday: bigint,
 *   address: string,
 * }} input
 * @returns {void}
 */
export function checkGuards(input) {
  const {
    policy, policyPath, network, asset, amount, fee,
    isNative, nativeBalance, tokenBalance, spentToday, address,
  } = input;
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

  if (isNative) {
    if (amount + fee > nativeBalance) {
      throw fundsError(asset, 'amount plus fee', {
        amount: units(amount),
        fee: units(fee),
        balance: units(nativeBalance),
        shortfall: units(amount + fee - nativeBalance),
        address,
      });
    }
    return;
  }

  if (tokenBalance < amount) {
    throw fundsError(asset, 'amount', {
      amount: units(amount),
      fee: units(fee),
      balance: units(tokenBalance),
      shortfall: units(amount - tokenBalance),
      address,
    });
  }

  const feeAsset = NATIVE_ASSET[network] ?? asset;
  if (fee > nativeBalance) {
    throw fundsError(feeAsset, 'fee', {
      amount: units(amount),
      fee: units(fee),
      balance: units(nativeBalance),
      shortfall: units(fee - nativeBalance),
      address,
    });
  }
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

/**
 * @param {string} asset short symbol the message must name
 * @param {string} cover what the balance failed to cover
 * @param {Record<string, string>} extra structured detail, including shortfall and address
 * @returns {InsufficientFunds}
 */
function fundsError(asset, cover, extra) {
  const { shortfall, address } = extra;
  return new InsufficientFunds(
    'insufficient-funds',
    `insufficient: ${asset} balance does not cover ${cover}; `
      + `shortfall ${shortfall} ${asset} base units; top up ${address}`,
    { asset, ...extra },
  );
}

/**
 * @param {bigint} value
 * @returns {string}
 */
function units(value) {
  return value.toString();
}
