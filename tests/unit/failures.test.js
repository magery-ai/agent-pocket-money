import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  InsufficientFundsError,
  IntrinsicGasTooLowError,
  InvalidChainIdError,
  NonceTooHighError,
  NonceTooLowError,
} from 'viem';
import {
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  SOLANA_ERROR__TRANSACTION_ERROR__ALREADY_PROCESSED,
  SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE,
  SolanaError,
} from '@solana/kit';
import {
  broadcastFailure as baseBroadcastFailure,
  isDefinitiveRejection as baseDefinitive,
} from '../../src/net/base/failures.mjs';
import {
  broadcastFailure as solanaBroadcastFailure,
  isDefinitiveRejection as solanaDefinitive,
} from '../../src/net/solana/failures.mjs';
import { ChainError } from '../../src/shared/errors.mjs';

test('base classifier accepts representative pre-acceptance rejections', () => {
  const errors = [
    new InsufficientFundsError(),
    new NonceTooHighError({ nonce: 0 }),
    new IntrinsicGasTooLowError({}),
    new InvalidChainIdError({ chainId: 1 }),
    new Error('nonce too low'),
    new Error('replacement transaction underpriced'),
    new Error('invalid sender'),
    new Error('insufficient funds for gas * price + value'),
    new Error('intrinsic gas too low'),
  ];
  for (const error of errors) assert.equal(baseDefinitive(error), true, String(error));
});

test('base classifier never calls transport or ambiguous failures definitive', () => {
  const errors = [
    new Error('request timed out'),
    Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }),
    new Error('already known'),
    new Error('transaction already imported'),
    new Error('known transaction'),
    new NonceTooLowError({ cause: /** @type {any} */ (new Error('already known')) }),
    new Error('fetch failed'),
    new Error('boom'),
  ];
  for (const error of errors) assert.equal(baseDefinitive(error), false, String(error));
});

test('solana classifier accepts representation pre-acceptance rejections', () => {
  const errors = [
    new SolanaError(SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE, /** @type {any} */ ({
      cause: new Error('Transaction simulation failed'),
    })),
    new SolanaError(SOLANA_ERROR__TRANSACTION_ERROR__BLOCKHASH_NOT_FOUND),
    new SolanaError(SOLANA_ERROR__TRANSACTION_ERROR__INSUFFICIENT_FUNDS_FOR_FEE),
    Object.assign(new Error('Transaction simulation failed: Error processing Instruction 0'), {
      name: 'SendTransactionError',
    }),
    new Error('Blockhash not found'),
    new Error('Program account not found'),
  ];
  for (const error of errors) assert.equal(solanaDefinitive(error), true, String(error));
});

test('solana classifier never calls transport or already-processed failures definitive', () => {
  const errors = [
    new Error('Transaction was not confirmed in 30.00 seconds'),
    Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
    new Error('This transaction has already been processed'),
    new Error('already known'),
    new Error('boom'),
    new SolanaError(SOLANA_ERROR__TRANSACTION_ERROR__ALREADY_PROCESSED),
  ];
  for (const error of errors) assert.equal(solanaDefinitive(error), false, String(error));
});

test('broadcastFailure marks only definitive rejections and leaks no SDK prose', () => {
  const base = baseBroadcastFailure(new InsufficientFundsError({ cause: /** @type {any} */ (new Error('balance 0')) }));
  assert.ok(base instanceof ChainError);
  assert.equal(base.reason, 'chain-error');
  assert.equal(base.detail.network, 'base');
  assert.equal(base.detail.method, 'broadcast');
  assert.equal(base.detail.definitive, true);
  assert.equal(JSON.stringify(base.detail).includes('balance 0'), false);

  const baseTransport = baseBroadcastFailure(new Error('request timed out'));
  assert.ok(baseTransport instanceof ChainError);
  assert.equal(baseTransport.detail.definitive, undefined);

  const solana = solanaBroadcastFailure(
    new SolanaError(
      SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
      /** @type {any} */ ({}),
    ),
  );
  assert.ok(solana instanceof ChainError);
  assert.equal(solana.detail.network, 'solana');
  assert.equal(solana.detail.method, 'broadcast');
  assert.equal(solana.detail.definitive, true);

  const solanaTransport = solanaBroadcastFailure(new Error('fetch failed'));
  assert.ok(solanaTransport instanceof ChainError);
  assert.equal(solanaTransport.detail.definitive, undefined);
});
