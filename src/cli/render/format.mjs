/** @typedef {'solana' | 'base'} Network */

/** @type {Record<Network, string>} */
const LABELS = { solana: 'devnet', base: 'sepolia' };

/**
 * The testnet label printed after a network name: `solana (devnet)`.
 *
 * @param {string} network
 * @returns {string}
 */
export function networkLabel(network) {
  return /** @type {Network} */ (network) === 'base' ? LABELS.base : LABELS.solana;
}

/**
 * Human amounts show at least two fraction digits without losing precision
 * (ruling R13): `5` -> `5.00`, `3.2` -> `3.20`, `0.001` stays `0.001`.
 *
 * @param {string} text canonical decimal string
 * @returns {string}
 */
export function padAmount(text) {
  const [whole, fraction = ''] = text.split('.');
  return fraction.length >= 2 ? text : `${whole}.${fraction.padEnd(2, '0')}`;
}

/**
 * A policy column value occupies seven characters, including the gap before the
 * next label; longer values keep a two-space gap instead of running together.
 *
 * @param {string} text
 * @returns {string}
 */
export function policyCell(text) {
  return text.length >= 7 ? `${text}  ` : text.padEnd(7);
}

/**
 * Is this canonical decimal exactly zero? Used to print a closed limit.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isZero(text) {
  return /^0(?:\.0+)?$/.test(text);
}
