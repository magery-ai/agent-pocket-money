import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TransactionReceiptNotFoundError,
  decodeFunctionData,
  parseAbi,
  parseTransaction,
} from 'viem';
import { factsFor } from '../../src/net/cluster.mjs';
import { createBaseAdapter } from '../../src/net/base.mjs';
import { ChainError, UsageError } from '../../src/shared/errors.mjs';

/** @typedef {import('../../src/net/adapter.mjs').Asset} Asset */
/** @typedef {import('../../src/net/adapter.mjs').SendIntent} SendIntent */

const fixture = /** @type {any} */ (
  JSON.parse(readFileSync(new URL('../fixtures/base/rpc.json', import.meta.url), 'utf8'))
);

/** @type {Asset} */
const ETH = { symbol: 'ETH', network: 'base', decimals: 18 };
/** @type {Asset} */
const USDC = { symbol: 'USDC', network: 'base', decimals: 6 };

const SEED = '01'.repeat(32);
const SEED_ADDRESS = '0x1a642f0e3c3af545e7acbd38b07251b3990914f1';
const RECIPIENT = '0x000000000000000000000000000000000000dead';
const USDC_ADDRESS = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
const ERC20 = parseAbi([
  'function balanceOf(address owner) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
]);

/**
 * A hand-written viem client seam. Every answer comes from the offline fixture;
 * the adapter never opens a socket in these tests.
 *
 * @param {{ getBalanceError?: unknown, sendError?: unknown }} [overrides]
 * @returns {any}
 */
function makeClient(overrides = {}) {
  const calls = {
    getBalance: /** @type {any[]} */ ([]),
    readContract: /** @type {any[]} */ ([]),
    estimateFeesPerGas: 0,
    estimateGas: /** @type {any[]} */ ([]),
    getTransactionCount: /** @type {any[]} */ ([]),
    sendRawTransaction: /** @type {any[]} */ ([]),
    getTransactionReceipt: /** @type {any[]} */ ([]),
  };

  return {
    calls,
    async getBalance(/** @type {any} */ args) {
      calls.getBalance.push(args);
      if (overrides.getBalanceError) throw overrides.getBalanceError;
      return BigInt(fixture.ethBalanceWei);
    },
    async readContract(/** @type {any} */ args) {
      calls.readContract.push(args);
      return BigInt(fixture.usdcBalance);
    },
    async estimateFeesPerGas() {
      calls.estimateFeesPerGas += 1;
      return {
        maxFeePerGas: BigInt(fixture.maxFeePerGas),
        maxPriorityFeePerGas: BigInt(fixture.maxPriorityFeePerGas),
      };
    },
    async estimateGas(/** @type {any} */ args) {
      calls.estimateGas.push(args);
      return BigInt(fixture.gasLimit);
    },
    async getTransactionCount(/** @type {any} */ args) {
      calls.getTransactionCount.push(args);
      return fixture.nonce;
    },
    async sendRawTransaction(/** @type {any} */ args) {
      calls.sendRawTransaction.push(args);
      if (overrides.sendError) throw overrides.sendError;
      return `0x${'ab'.repeat(32)}`;
    },
    async getTransactionReceipt(/** @type {{ hash: string }} */ args) {
      calls.getTransactionReceipt.push(args);
      const receipt = fixture.receipts[args.hash];
      if (receipt !== undefined) return receipt;
      throw new TransactionReceiptNotFoundError({ hash: /** @type {`0x${string}`} */ (args.hash) });
    },
  };
}

/**
 * @param {ReturnType<typeof makeClient>} [client]
 * @returns {ReturnType<typeof createBaseAdapter>}
 */
function adapter(client = makeClient()) {
  return createBaseAdapter({ client });
}

test('exposes the Base network and its two hardcoded assets', () => {
  const base = adapter();
  assert.equal(base.network, 'base');
  assert.deepEqual(base.assets(), [ETH, USDC]);
});

test('the mainnet adapter uses the mainnet RPC, USDC contract and chain id', async () => {
  let seenUrl;
  let seenChain;
  const client = makeClient();
  const base = createBaseAdapter({
    cluster: 'mainnet',
    createClient: (url, chain) => { seenUrl = url; seenChain = chain; return client; },
  });
  assert.equal(seenUrl, factsFor('mainnet').base.rpcUrl);
  assert.equal(seenChain, factsFor('mainnet').base.chain);
  await base.balanceOf(SEED_ADDRESS, USDC);
  assert.equal(client.calls.readContract[0].address, factsFor('mainnet').base.usdcAddress);
  const { raw } = await base.buildAndSign(
    { network: 'base', asset: ETH, to: RECIPIENT, amount: '1' },
    SEED,
  );
  assert.equal(parseTransaction(/** @type {`0x${string}`} */ (raw)).chainId, 8453);
});

test('addressOf derives the known secp256k1 vector and rejects bad keys', () => {
  const base = adapter();
  assert.equal(base.addressOf(SEED), SEED_ADDRESS);
  assert.equal(base.addressOf(`0x${SEED}`), SEED_ADDRESS);
  assert.equal(base.addressOf(SEED), base.addressOf(SEED));
  assert.notEqual(base.addressOf(SEED), base.addressOf('02'.repeat(32)));

  for (const bad of ['', '01', 'zz'.repeat(32), '01'.repeat(31), `${SEED}00`, '00'.repeat(32)]) {
    assert.throws(
      () => base.addressOf(bad),
      (error) => error instanceof UsageError
        && error.reason === 'usage'
        && (bad === '' || !error.message.includes(bad))
        && (bad === '' || !JSON.stringify(error.detail).includes(bad)),
    );
  }
});

test('normalizeAddress lowercases a 20-byte hex address and rejects anything else', () => {
  const base = adapter();
  assert.equal(
    base.normalizeAddress('0xAbC0000000000000000000000000000000000001'),
    '0xabc0000000000000000000000000000000000001',
  );
  assert.equal(base.normalizeAddress(SEED_ADDRESS.toUpperCase().replace('0X', '0x')), SEED_ADDRESS);
  assert.equal(base.normalizeAddress(base.normalizeAddress(RECIPIENT)), RECIPIENT);

  for (const bad of ['', '0xabc', RECIPIENT.slice(2), `${RECIPIENT}00`, '0xzz00000000000000000000000000000000000001']) {
    assert.throws(
      () => base.normalizeAddress(bad),
      (error) => error instanceof UsageError && error.reason === 'usage',
    );
  }
});

test('balanceOf returns canonical ETH and USDC amounts from the fixture', async () => {
  const client = makeClient();
  const base = adapter(client);

  assert.equal(await base.balanceOf(SEED_ADDRESS, ETH), '0.42');
  assert.equal(await base.balanceOf(SEED_ADDRESS, USDC), '3.2');

  assert.deepEqual(client.calls.getBalance, [{ address: SEED_ADDRESS }]);
  assert.equal(client.calls.readContract.length, 1);
  assert.equal(client.calls.readContract[0].address, USDC_ADDRESS);
  assert.equal(client.calls.readContract[0].functionName, 'balanceOf');
  assert.deepEqual(client.calls.readContract[0].args, [SEED_ADDRESS]);
});

test('balanceOf refuses an address or asset this adapter does not support', async () => {
  const base = adapter();
  await assert.rejects(
    base.balanceOf('0xabc', ETH),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  await assert.rejects(
    base.balanceOf(SEED_ADDRESS, { symbol: 'SOL', network: 'solana', decimals: 9 }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
});

test('an RPC failure becomes a ChainError without naming the address or key', async () => {
  const base = adapter(makeClient({ getBalanceError: new Error('boom') }));
  await assert.rejects(
    base.balanceOf(SEED_ADDRESS, ETH),
    (error) => error instanceof ChainError
      && error.reason === 'chain-error'
      && !JSON.stringify(error.detail).includes(SEED),
  );
});

test('estimateFee multiplies gas by maxFeePerGas, then by 1.5 and rounds up in wei', async () => {
  const client = makeClient();
  const base = adapter(client);
  /** @type {SendIntent} */
  const intent = { network: 'base', asset: ETH, to: RECIPIENT, amount: '1' };

  const estimate = await base.estimateFee(intent);

  // 21001 * 1000000001 = 21001000021001 wei; 1.5x rounded up = 31501500031502 wei.
  assert.deepEqual(estimate, { amount: '0.000031501500031502', asset: ETH });
  assert.equal(client.calls.estimateFeesPerGas, 1);
  assert.equal(client.calls.estimateGas.length, 1);
  assert.equal(client.calls.estimateGas[0].to, RECIPIENT);
  assert.equal(client.calls.estimateGas[0].value, 1000000000000000000n);
});

test('estimateFee estimates USDC as a call to the token contract', async () => {
  const client = makeClient();
  const base = adapter(client);
  /** @type {SendIntent} */
  const intent = { network: 'base', asset: USDC, to: RECIPIENT, amount: '1.25' };

  const estimate = await base.estimateFee(intent);
  assert.deepEqual(estimate.asset, ETH);

  const call = client.calls.estimateGas[0];
  assert.equal(call.to, USDC_ADDRESS);
  assert.equal(call.value, undefined);
  const decoded = decodeFunctionData({ abi: ERC20, data: call.data });
  assert.equal(decoded.functionName, 'transfer');
  assert.equal(String(decoded.args[0]).toLowerCase(), RECIPIENT);
  assert.equal(decoded.args[1], 1250000n);
});

test('buildAndSign returns a 0x hash and raw EIP-1559 bytes without the key', async () => {
  const client = makeClient();
  const base = adapter(client);
  /** @type {SendIntent} */
  const intent = { network: 'base', asset: ETH, to: RECIPIENT, amount: '0.5' };

  const result = await base.buildAndSign(intent, SEED);

  assert.match(result.hash, /^0x[0-9a-f]{64}$/);
  assert.match(result.raw, /^0x[0-9a-f]+$/);
  assert.ok(!JSON.stringify(result).includes(SEED));
  assert.ok(!result.raw.includes(SEED));

  const tx = parseTransaction(/** @type {`0x${string}`} */ (result.raw));
  assert.equal(tx.type, 'eip1559');
  assert.equal(tx.chainId, 84532);
  assert.equal(tx.to, RECIPIENT);
  assert.equal(tx.value, 500000000000000000n);
  assert.equal(tx.nonce, fixture.nonce);
  assert.equal(tx.gas, BigInt(fixture.gasLimit));
  assert.equal(tx.maxFeePerGas, BigInt(fixture.maxFeePerGas));
  assert.equal(tx.maxPriorityFeePerGas, BigInt(fixture.maxPriorityFeePerGas));

  assert.deepEqual(client.calls.getTransactionCount, [
    { address: SEED_ADDRESS, blockTag: 'pending' },
  ]);
  assert.equal(client.calls.sendRawTransaction.length, 0);
});

test('buildAndSign supports the USDC transfer path and rejects a bad key', async () => {
  const base = adapter();
  /** @type {SendIntent} */
  const intent = { network: 'base', asset: USDC, to: RECIPIENT, amount: '1.25' };

  const { raw } = await base.buildAndSign(intent, SEED);
  const tx = parseTransaction(/** @type {`0x${string}`} */ (raw));
  assert.equal(tx.to, USDC_ADDRESS);
  const data = /** @type {`0x${string}`} */ (tx.data);
  const decoded = decodeFunctionData({ abi: ERC20, data });
  assert.equal(decoded.functionName, 'transfer');
  assert.equal(String(decoded.args[0]).toLowerCase(), RECIPIENT);
  assert.equal(decoded.args[1], 1250000n);
  assert.ok(tx.value === undefined || tx.value === 0n);
  assert.ok(!raw.includes(SEED));

  const badKey = 'zz'.repeat(32);
  await assert.rejects(
    base.buildAndSign(intent, badKey),
    (error) => error instanceof UsageError
      && error.reason === 'usage'
      && !error.message.includes(badKey)
      && !JSON.stringify(error.detail).includes(badKey),
  );
});

test('preflight is a no-op after validating the destination and asset', async () => {
  const base = adapter();
  await base.preflight(RECIPIENT.toUpperCase().replace('0X', '0x'), ETH);
  await base.preflight(RECIPIENT, USDC);

  await assert.rejects(
    base.preflight('0xabc', ETH),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  await assert.rejects(
    base.preflight(RECIPIENT, { symbol: 'SOL', network: 'solana', decimals: 9 }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
});

test('broadcast sends exactly the signed bytes it is handed', async () => {
  const client = makeClient();
  const base = adapter(client);
  /** @type {SendIntent} */
  const intent = { network: 'base', asset: ETH, to: RECIPIENT, amount: '0.1' };
  const { raw } = await base.buildAndSign(intent, SEED);

  await base.broadcast(raw);
  assert.deepEqual(client.calls.sendRawTransaction, [{ serializedTransaction: raw }]);

  const failing = adapter(makeClient({ sendError: new Error('rejected') }));
  await assert.rejects(
    failing.broadcast(raw),
    (error) => error instanceof ChainError && error.reason === 'chain-error',
  );
});

test('statusOf maps missing, reverted and successful receipts to three outcomes', async () => {
  const base = adapter();

  assert.equal(await base.statusOf('no-record'), 'unknown');
  assert.equal(await base.statusOf('reverted'), 'failed');
  assert.equal(await base.statusOf('settled'), 'settled');

  await assert.rejects(
    base.statusOf('pending'),
    (error) => error instanceof ChainError && error.reason === 'chain-error',
  );
});
