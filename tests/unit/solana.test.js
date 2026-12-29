import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  address,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getInstructionsFromCompiledTransactionMessage,
  getTransactionDecoder,
} from '@solana/kit';
import {
  findAssociatedTokenPda,
  parseTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import { factsFor } from '../../src/net/cluster.mjs';
import { createSolanaAdapter } from '../../src/net/solana.mjs';
import { ChainError, UsageError } from '../../src/shared/errors.mjs';

/** @typedef {import('../../src/net/adapter.mjs').Asset} Asset */
/** @typedef {import('../../src/net/adapter.mjs').SendIntent} SendIntent */

const fixture = /** @type {any} */ (
  JSON.parse(readFileSync(new URL('../fixtures/solana/rpc.json', import.meta.url), 'utf8'))
);

/** @type {Asset} */
const SOL = { symbol: 'SOL', network: 'solana', decimals: 9 };
/** @type {Asset} */
const USDC = { symbol: 'USDC', network: 'solana', decimals: 6 };

const SEED = '01'.repeat(32);
const SEED_ADDRESS = 'AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9';
const PLAIN_ADDRESS = 'So11111111111111111111111111111111111111112';

/**
 * A hand-written JSON-RPC seam. Every response comes from the offline fixture;
 * the adapter never sees a socket in these tests.
 *
 * @param {{ feeLamports?: string, tokenBalanceError?: unknown }} [overrides]
 * @returns {any}
 */
function makeRpc(overrides = {}) {
  const feeLamports = overrides.feeLamports ?? fixture.feeLamports;
  const calls = {
    getLatestBlockhash: 0,
    getBalance: /** @type {string[]} */ ([]),
    getAccountInfo: /** @type {string[]} */ ([]),
    getTokenAccountBalance: /** @type {string[]} */ ([]),
    getFeeForMessage: /** @type {string[]} */ ([]),
    sendTransaction: /** @type {string[]} */ ([]),
    getSignatureStatuses: /** @type {string[][]} */ ([]),
    getSignatureStatusesOptions: /** @type {(Record<string, unknown> | undefined)[]} */ ([]),
  };

  return {
    calls,
    getLatestBlockhash() {
      calls.getLatestBlockhash += 1;
      return {
        send: async () => ({
          value: {
            blockhash: fixture.blockhash,
            lastValidBlockHeight: BigInt(fixture.lastValidBlockHeight),
          },
        }),
      };
    },
    getBalance(/** @type {string} */ address) {
      calls.getBalance.push(address);
      return { send: async () => ({ value: BigInt(fixture.solLamports) }) };
    },
    getAccountInfo(/** @type {string} */ address) {
      calls.getAccountInfo.push(address);
      return {
        send: async () => ({
          value: address === fixture.ata.present ? { owner: 'Tokenkeg', lamports: 2039280n } : null,
        }),
      };
    },
    getTokenAccountBalance(/** @type {string} */ address) {
      calls.getTokenAccountBalance.push(address);
      if (address !== fixture.ata.present) {
        throw overrides.tokenBalanceError ?? new Error('Invalid param: could not find account');
      }
      return {
        send: async () => ({
          value: { amount: fixture.usdcAmount, decimals: fixture.usdcDecimals },
        }),
      };
    },
    getFeeForMessage(/** @type {string} */ message) {
      calls.getFeeForMessage.push(message);
      return { send: async () => ({ value: BigInt(feeLamports) }) };
    },
    sendTransaction(/** @type {string} */ raw) {
      calls.sendTransaction.push(raw);
      return { send: async () => fixture.signature };
    },
    getSignatureStatuses(/** @type {string[]} */ signatures, /** @type {Record<string, unknown>} */ options) {
      calls.getSignatureStatuses.push(signatures);
      calls.getSignatureStatusesOptions.push(options);
      return {
        send: async () => ({
          value: signatures.map((item) => fixture.signatureStatuses[item] ?? null),
        }),
      };
    },
  };
}

/**
 * @param {ReturnType<typeof makeRpc>} [rpc]
 * @returns {ReturnType<typeof createSolanaAdapter>}
 */
function adapter(rpc = makeRpc()) {
  return createSolanaAdapter({ rpc });
}

test('exposes the Solana network and its two hardcoded assets', () => {
  const solana = adapter();
  assert.equal(solana.network, 'solana');
  assert.deepEqual(solana.assets(), [SOL, USDC]);
});

test('the mainnet adapter uses the mainnet RPC and USDC mint', async () => {
  let rpcUrl;
  const rpc = makeRpc();
  const solana = createSolanaAdapter({
    cluster: 'mainnet',
    rpc,
    createRpc: (url) => { rpcUrl = url; return rpc; },
  });
  assert.equal(rpcUrl, factsFor('mainnet').solana.rpcUrl);
  await solana.balanceOf(SEED_ADDRESS, USDC);
  const [expectedAta] = await findAssociatedTokenPda({
    owner: address(SEED_ADDRESS),
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
    mint: address(factsFor('mainnet').solana.usdcMint),
  });
  assert.ok(rpc.calls.getTokenAccountBalance.includes(expectedAta));

  /** @type {SendIntent} */
  const intent = { network: 'solana', asset: USDC, to: PLAIN_ADDRESS, amount: '1.25' };
  const { raw } = await solana.buildAndSign(intent, SEED);
  const decoded = getTransactionDecoder().decode(new Uint8Array(Buffer.from(raw, 'base64')));
  const compiled = getCompiledTransactionMessageDecoder().decode(decoded.messageBytes);
  const [instruction] = getInstructionsFromCompiledTransactionMessage(compiled);
  const parsed = parseTransferCheckedInstruction(/** @type {any} */ (instruction));
  assert.equal(parsed.accounts.mint.address, factsFor('mainnet').solana.usdcMint);
});

test('addressOf derives the known ed25519 vector and rejects bad seeds', () => {
  const solana = adapter();
  assert.equal(solana.addressOf(SEED), SEED_ADDRESS);
  assert.equal(solana.addressOf(SEED), solana.addressOf(SEED));
  assert.notEqual(solana.addressOf(SEED), solana.addressOf('02'.repeat(32)));

  for (const bad of ['', '01', 'zz'.repeat(32), '01'.repeat(31), `${'01'.repeat(32)}00`]) {
    assert.throws(
      () => solana.addressOf(bad),
      (error) => error instanceof UsageError
        && error.reason === 'usage'
        && (bad === '' || !error.message.includes(bad))
        && (bad === '' || !JSON.stringify(error.detail).includes(bad)),
    );
  }
});

test('normalizeAddress round-trips a 32-byte base58 address, case-sensitively', () => {
  const solana = adapter();
  assert.equal(solana.normalizeAddress(SEED_ADDRESS), SEED_ADDRESS);
  assert.equal(solana.normalizeAddress(PLAIN_ADDRESS), PLAIN_ADDRESS);
  assert.equal(solana.normalizeAddress(solana.addressOf(SEED)), SEED_ADDRESS);

  for (const bad of [SEED_ADDRESS.toLowerCase(), '0OIl', '1'.repeat(31), 'not an address']) {
    assert.throws(
      () => solana.normalizeAddress(bad),
      (error) => error instanceof UsageError && error.reason === 'usage',
    );
  }
});

test('balanceOf returns canonical SOL and USDC amounts from the fixture', async () => {
  const rpc = makeRpc();
  const solana = adapter(rpc);

  assert.equal(await solana.balanceOf(SEED_ADDRESS, SOL), '0.420000005');
  assert.equal(await solana.balanceOf(SEED_ADDRESS, USDC), '3.2');
  assert.deepEqual(rpc.calls.getBalance, [SEED_ADDRESS]);
  assert.ok(rpc.calls.getTokenAccountBalance.includes(fixture.ata.present));
});

test('balanceOf reads the server text from the structured production error', async () => {
  const productionError = Object.assign(new Error('Server responded with an error.'), {
    context: { __serverMessage: 'Invalid param: could not find account' },
  });
  assert.equal(
    await adapter(makeRpc({ tokenBalanceError: productionError })).balanceOf(PLAIN_ADDRESS, USDC),
    '0',
  );

  const causedError = new Error('RPC failed', {
    cause: new Error('Invalid param: could not find account'),
  });
  assert.equal(
    await adapter(makeRpc({ tokenBalanceError: causedError })).balanceOf(PLAIN_ADDRESS, USDC),
    '0',
  );
});

test('an unrelated token-account RPC failure still becomes a ChainError', async () => {
  const unrelated = Object.assign(new Error('Server responded with an error.'), {
    context: { __serverMessage: 'rate limit exceeded' },
  });
  await assert.rejects(
    adapter(makeRpc({ tokenBalanceError: unrelated })).balanceOf(PLAIN_ADDRESS, USDC),
    (error) => error instanceof ChainError && error.reason === 'chain-error',
  );
});

test('estimateFee multiplies the live fee by 1.5 and rounds up', async () => {
  const rpc = makeRpc({ feeLamports: '5001' });
  const solana = adapter(rpc);
  /** @type {SendIntent} */
  const intent = { network: 'solana', asset: SOL, to: PLAIN_ADDRESS, amount: '1' };

  const estimate = await solana.estimateFee(intent);
  assert.deepEqual(estimate, { amount: '0.000007502', asset: SOL });
  assert.equal(rpc.calls.getLatestBlockhash, 1);
  assert.equal(rpc.calls.getFeeForMessage.length, 1);
  assert.ok(rpc.calls.getFeeForMessage[0].length > 0);
});

test('estimateFee trims trailing zeros and keeps a whole lamport', async () => {
  const solana = adapter(makeRpc({ feeLamports: '5000' }));
  /** @type {SendIntent} */
  const intent = { network: 'solana', asset: USDC, to: PLAIN_ADDRESS, amount: '1' };
  const estimate = await solana.estimateFee(intent);
  assert.equal(estimate.amount, '0.0000075');
  assert.deepEqual(estimate.asset, SOL);
});

test('preflight requires an existing USDC destination ATA and never creates one', async () => {
  const rpc = makeRpc();
  const solana = adapter(rpc);

  await solana.preflight(SEED_ADDRESS, USDC);
  assert.deepEqual(rpc.calls.getAccountInfo, [fixture.ata.present]);

  await assert.rejects(
    solana.preflight(PLAIN_ADDRESS, USDC),
    (error) => error instanceof ChainError && error.reason === 'chain-error',
  );
  assert.deepEqual(rpc.calls.getAccountInfo, [fixture.ata.present, fixture.ata.absent]);

  await solana.preflight(PLAIN_ADDRESS, SOL);
  assert.equal(rpc.calls.getAccountInfo.length, 2);
});

test('buildAndSign returns a base58 signature and key-free base64 wire bytes', async () => {
  const solana = adapter();
  /** @type {SendIntent} */
  const intent = { network: 'solana', asset: SOL, to: SEED_ADDRESS, amount: '0.5' };

  const first = await solana.buildAndSign(intent, SEED);
  const second = await solana.buildAndSign(intent, SEED);
  assert.deepEqual(first, second);
  assert.equal(typeof first.hash, 'string');
  assert.equal(getBase58Encoder().encode(first.hash).length, 64);
  assert.equal(typeof first.raw, 'string');
  assert.ok(Buffer.from(first.raw, 'base64').length > 0);
  assert.ok(!JSON.stringify(first).includes(SEED));
  assert.ok(!first.raw.includes(SEED));

  const decoded = getTransactionDecoder().decode(new Uint8Array(Buffer.from(first.raw, 'base64')));
  assert.ok(decoded.messageBytes.length > 0);
  const signatures = Object.values(decoded.signatures);
  assert.equal(signatures.length, 1);
  assert.ok(signatures[0] instanceof Uint8Array && signatures[0].length === 64);
});

test('buildAndSign supports the USDC TransferChecked path', async () => {
  const solana = adapter();
  /** @type {SendIntent} */
  const intent = { network: 'solana', asset: USDC, to: PLAIN_ADDRESS, amount: '1.25' };

  const { hash, raw } = await solana.buildAndSign(intent, SEED);
  assert.equal(getBase58Encoder().encode(hash).length, 64);
  const decoded = getTransactionDecoder().decode(new Uint8Array(Buffer.from(raw, 'base64')));
  assert.ok(decoded.messageBytes.length > 0);
  assert.ok(!raw.includes(SEED));

  await assert.rejects(
    solana.buildAndSign(intent, 'not-a-key'),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
});

test('broadcast sends exactly the base64 bytes it is handed', async () => {
  const rpc = makeRpc();
  const solana = adapter(rpc);
  /** @type {SendIntent} */
  const intent = { network: 'solana', asset: SOL, to: SEED_ADDRESS, amount: '0.1' };
  const { raw } = await solana.buildAndSign(intent, SEED);

  await solana.broadcast(raw);
  assert.deepEqual(rpc.calls.sendTransaction, [raw]);
});

test('statusOf maps not-found, reverted and successful receipts to three outcomes', async () => {
  const solana = adapter();

  assert.equal(await solana.statusOf('unknown-signature'), 'unknown');
  assert.equal(await solana.statusOf('reverted-signature'), 'failed');
  assert.equal(await solana.statusOf('settled-signature'), 'settled');
});

test('statusOf searches transaction history', async () => {
  const rpc = makeRpc();
  const solana = adapter(rpc);

  assert.equal(await solana.statusOf('settled-signature'), 'settled');
  assert.deepEqual(rpc.calls.getSignatureStatusesOptions, [{ searchTransactionHistory: true }]);
});
