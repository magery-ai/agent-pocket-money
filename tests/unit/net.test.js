import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptersFor, expiryMsFor } from '../../src/net/index.mjs';
import { UsageError } from '../../src/shared/errors.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

/** @typedef {import('../../src/net/adapter.mjs').SendIntent} SendIntent */

const SEED = '11'.repeat(32);
const OTHER_SEED = '22'.repeat(32);

test('selects adapters for a cluster and rejects an unknown cluster', () => {
  const adapters = adaptersFor('testnet');
  assert.equal(adapters.solana.network, 'solana');
  assert.equal(adapters.base.network, 'base');
  assert.throws(() => adaptersFor('devnet'), UsageError);
  assert.throws(
    () => expiryMsFor('ethereum'),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
});

test('lists the four hardcoded assets on the right networks', () => {
  const adapters = adaptersFor('testnet');
  const solana = adapters.solana.assets();
  assert.deepEqual(
    solana.map(({ symbol, network, decimals }) => ({ symbol, network, decimals })),
    [
      { symbol: 'SOL', network: 'solana', decimals: 9 },
      { symbol: 'USDC', network: 'solana', decimals: 6 },
    ],
  );

  const base = adapters.base.assets();
  assert.deepEqual(
    base.map(({ symbol, network, decimals }) => ({ symbol, network, decimals })),
    [
      { symbol: 'ETH', network: 'base', decimals: 18 },
      { symbol: 'USDC', network: 'base', decimals: 6 },
    ],
  );
});

test('expiry follows the network: Solana expires, Base never does', () => {
  assert.equal(expiryMsFor('solana'), 90_000);
  assert.equal(expiryMsFor('base'), null);
});

test('both real adapters derive canonical addresses without the network', () => {
  const adapters = adaptersFor('testnet');
  assert.equal(typeof adapters.solana.addressOf(SEED), 'string');

  const base = adapters.base;
  const address = base.addressOf(SEED);
  assert.match(address, /^0x[0-9a-f]{40}$/);
  assert.equal(base.normalizeAddress(address.toUpperCase().replace('0X', '0x')), address);
});

test('the fake adapter is deterministic for a network and seed', async () => {
  const first = makeFakeAdapter({ network: 'solana' });
  const second = makeFakeAdapter({ network: 'solana' });

  assert.equal(first.addressOf(SEED), second.addressOf(SEED));
  assert.notEqual(first.addressOf(SEED), first.addressOf(OTHER_SEED));
  assert.equal(first.normalizeAddress(first.addressOf(SEED)), first.addressOf(SEED));

  const base = makeFakeAdapter({ network: 'base' });
  const baseAddress = base.addressOf(SEED);
  assert.match(baseAddress, /^0x[0-9a-f]{40}$/);
  assert.equal(base.normalizeAddress(baseAddress.toUpperCase().replace('0X', '0x')), baseAddress);

  const native = first.assets().find((asset) => asset.symbol === 'SOL');
  assert.ok(native);
  const estimate = await first.estimateFee({ network: 'solana', asset: native, to: baseAddress, amount: '1' });
  assert.deepEqual(estimate.asset, native);
});

test('the fake adapter returns canonical balances, fees and a stable signature', async () => {
  const fake = makeFakeAdapter({
    network: 'solana',
    balances: { SOL: '0.42', USDC: '3.20' },
    fees: { SOL: '0.000005' },
  });
  const [sol, usdc] = fake.assets();

  assert.equal(await fake.balanceOf(fake.addressOf(SEED), sol), '0.42');
  assert.equal(await fake.balanceOf(fake.addressOf(SEED), usdc), '3.20');

  /** @type {SendIntent} */
  const intent = { network: 'solana', asset: usdc, to: fake.addressOf(OTHER_SEED), amount: '1.5' };
  const fee = await fake.estimateFee(intent);
  assert.deepEqual(fee, {
    amount: '0.000005',
    asset: { symbol: 'SOL', network: 'solana', decimals: 9 },
  });

  const first = await fake.buildAndSign(intent, SEED);
  const second = await fake.buildAndSign(intent, SEED);
  assert.deepEqual(first, second);
  assert.equal(typeof first.hash, 'string');
  assert.equal(typeof first.raw, 'string');
  assert.notDeepEqual(await fake.buildAndSign({ ...intent, amount: '1.6' }, SEED), first);
});

test('the fake adapter records every call and honours per-method overrides', async () => {
  const fake = makeFakeAdapter({
    network: 'base',
    statuses: ['unknown', 'failed'],
    preflight: async () => {},
  });
  const [eth] = fake.assets();
  /** @type {SendIntent} */
  const intent = { network: 'base', asset: eth, to: fake.addressOf(SEED), amount: '0.01' };

  await fake.preflight(intent.to, eth);
  const { raw } = await fake.buildAndSign(intent, SEED);
  await fake.broadcast(raw);
  assert.equal(await fake.statusOf('hash-1'), 'unknown');
  assert.equal(await fake.statusOf('hash-2'), 'failed');

  assert.equal(fake.calls.preflight, 1);
  assert.equal(fake.calls.buildAndSign, 1);
  assert.equal(fake.calls.broadcast, 1);
  assert.equal(fake.calls.statusOf, 2);
  assert.deepEqual(fake.log.preflight[0], [intent.to, eth]);
  assert.deepEqual(fake.log.broadcast[0], [raw]);
  assert.deepEqual(fake.log.buildAndSign[0], [intent, SEED]);

  const overridden = makeFakeAdapter({
    network: 'solana',
    balanceOf: async () => '7',
  });
  assert.equal(await overridden.balanceOf('any', overridden.assets()[0]), '7');
  assert.equal(overridden.calls.balanceOf, 1);
});
