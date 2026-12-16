import {
  address,
  appendTransactionMessageInstruction,
  compileTransactionMessage,
  createTransactionMessage,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageEncoder,
  getSignatureFromTransaction,
  setTransactionMessageFeePayer,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
} from '@solana/kit';
import {
  findAssociatedTokenPda,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import { getTransferSolInstruction } from '@solana-program/system';
import { USDC_DECIMALS } from './assets.mjs';

/** @typedef {import('@solana/kit').Address} Address */
/** @typedef {import('@solana/kit').Instruction} Instruction */
/** @typedef {import('@solana/kit').KeyPairSigner} KeyPairSigner */
/** @typedef {import('./rpc.mjs').LatestBlockhash} LatestBlockhash */

/**
 * @param {string} owner
 * @param {string} usdcMint
 * @returns {Promise<Address>}
 */
export async function associatedTokenAddress(owner, usdcMint) {
  const [ata] = await findAssociatedTokenPda({
    owner: address(owner),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: address(usdcMint),
  });
  return ata;
}

/**
 * Pick the instruction the design mandates: System transfer for SOL,
 * SPL Token `TransferChecked` for USDC.
 *
 * @param {KeyPairSigner} signer
 * @param {import('../adapter.mjs').Asset} asset
 * @param {string} to
 * @param {bigint} amount
 * @param {string} usdcMint
 * @returns {Promise<Instruction>}
 */
export async function instructionFor(signer, asset, to, amount, usdcMint) {
  if (asset.symbol === 'SOL') {
    return getTransferSolInstruction({ source: signer, destination: address(to), amount });
  }
  const [source, destination] = await Promise.all([
    associatedTokenAddress(signer.address, usdcMint),
    associatedTokenAddress(to, usdcMint),
  ]);
  return getTransferCheckedInstruction({
    source,
    mint: address(usdcMint),
    destination,
    authority: signer,
    amount,
    decimals: USDC_DECIMALS,
  });
}

/**
 * @param {object} args
 * @param {KeyPairSigner} args.signer
 * @param {Instruction} args.instruction
 * @param {LatestBlockhash} args.latest
 */
export function transactionMessage({ signer, instruction, latest }) {
  const withPayer = setTransactionMessageFeePayerSigner(signer, createTransactionMessage({ version: 0 }));
  const withLifetime = setTransactionMessageLifetimeUsingBlockhash(latest, withPayer);
  return appendTransactionMessageInstruction(instruction, withLifetime);
}

/**
 * Sign locally and return the two contract fields: base58 signature and the
 * base64 wire transaction the ledger stores.
 *
 * @param {ReturnType<typeof transactionMessage>} message
 * @returns {Promise<{ hash: string, raw: string }>}
 */
export async function signTransaction(message) {
  const signed = await signTransactionMessageWithSigners(message);
  return {
    hash: String(getSignatureFromTransaction(signed)),
    raw: String(getBase64EncodedWireTransaction(signed)),
  };
}

/**
 * A minimal valid message for `getFeeForMessage`. Fee is charged per
 * signature, so the estimate needs a fee payer and a lifetime, not a key.
 *
 * @param {object} args
 * @param {string} args.feePayer
 * @param {LatestBlockhash} args.latest
 * @returns {string}
 */
export function feeMessageBase64({ feePayer, latest }) {
  const withPayer = setTransactionMessageFeePayer(address(feePayer), createTransactionMessage({ version: 0 }));
  const withLifetime = setTransactionMessageLifetimeUsingBlockhash(latest, withPayer);
  const compiled = compileTransactionMessage(withLifetime);
  const bytes = getCompiledTransactionMessageEncoder().encode(compiled);
  return getBase64Decoder().decode(bytes);
}
