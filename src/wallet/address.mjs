const PREFIX_LENGTH = 4;

/**
 * Shorten an address for human output: the first four characters plus `...`.
 * This is presentation only; signing always uses the full address.
 *
 * @param {string} address
 * @returns {string}
 */
export function shortAddress(address) {
  return `${address.slice(0, PREFIX_LENGTH)}...`;
}
