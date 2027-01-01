import { address } from '@solana/kit';

/**
 * The two compute-budget instructions of a payment (design: x402 §3.2). The
 * reference facilitator enforces that a version-0 payment carries both, in this
 * order and before the transfer, and rejects a transaction without them. Writing
 * them as bytes rather than importing `@solana-program/compute-budget` is what
 * keeps this wallet on four dependencies: the program has no accounts, and its
 * payload is one discriminator byte and one little-endian integer.
 */

/** @typedef {import('@solana/kit').Instruction} Instruction */

/**
 * The program, a fixed address on every Solana cluster: 43 characters, decoding to
 * `0306466fe5211732ffecadba72c39be7bc8ce5bbc5f7126b2c439b3a40000000`. One character
 * longer is a different 32-byte key with no account at it, and a payment that calls a
 * program which does not exist fails after the signature exists — so `tests/unit/x402-sign.test.js`
 * pins these bytes, not this string.
 */
const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';

/** `SetComputeUnitLimit` is instruction 2 of the program's enumeration. */
const SET_COMPUTE_UNIT_LIMIT = 2;

/** `SetComputeUnitPrice` is instruction 3, and its argument is 64 bits. */
const SET_COMPUTE_UNIT_PRICE = 3;

/** What the reference client asks for: a transfer-checked and a memo fit in it. */
export const DEFAULT_COMPUTE_UNIT_LIMIT = 20_000;

/** One micro-lamport per signature. The seller pays the fee, so APM does not price it. */
export const DEFAULT_COMPUTE_UNIT_PRICE_MICROLAMPORTS = 1;

/**
 * A unit budget the sponsor will not have to top up: four instructions of two
 * well-known programs. A larger number is a payment the facilitator may refuse as
 * a compute abuse, so this is not a knob to turn upward.
 *
 * @param {number} units
 * @returns {Instruction}
 */
export function computeBudgetLimit(units) {
  const data = Buffer.alloc(5);
  data.writeUInt8(SET_COMPUTE_UNIT_LIMIT, 0);
  data.writeUInt32LE(units, 1);
  return { programAddress: address(COMPUTE_BUDGET_PROGRAM), accounts: [], data };
}

/**
 * The fee per compute unit, in micro-lamports.
 *
 * @param {number | bigint} microLamports
 * @returns {Instruction}
 */
export function computeBudgetPrice(microLamports) {
  const data = Buffer.alloc(9);
  data.writeUInt8(SET_COMPUTE_UNIT_PRICE, 0);
  data.writeBigUInt64LE(BigInt(microLamports), 1);
  return { programAddress: address(COMPUTE_BUDGET_PROGRAM), accounts: [], data };
}

/**
 * The pair, in the order the seller's layout check expects and as the first two
 * instructions of the message.
 *
 * @returns {Instruction[]}
 */
export function computeBudget() {
  return [
    computeBudgetLimit(DEFAULT_COMPUTE_UNIT_LIMIT),
    computeBudgetPrice(DEFAULT_COMPUTE_UNIT_PRICE_MICROLAMPORTS),
  ];
}
