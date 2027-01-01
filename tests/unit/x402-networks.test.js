import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { X402_CAIP2, X402_NETWORKS, x402Network } from '../../src/x402/networks.mjs';
import { chainId, sameAsset, x402Asset } from '../../src/x402/assets.mjs';
import { CLUSTERS, clusterLabel, factsFor } from '../../src/net/cluster.mjs';

const EVM_MAINNET = 'eip155:8453';
const EVM_SEPOLIA = 'eip155:84532';
const SVM_MAINNET = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp';
const SVM_DEVNET = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1';

/**
 * A row that is expected to exist: reading the table is the assertion, so a test
 * that asks for a chain it does not have fails on the missing row rather than on
 * the property it was about to compare.
 *
 * @param {string} caip2
 */
function rowOf(caip2) {
  const found = x402Network(caip2);
  assert.ok(found, `${caip2} is payable`);
  return found;
}

/** @param {string} caip2 */
function assetOf(caip2) {
  const found = x402Asset(caip2);
  assert.ok(found, `${caip2} has an asset`);
  return found;
}

test('the network table holds exactly the four CAIP-2 chains of the two clusters', () => {
  assert.deepEqual([...X402_CAIP2].sort(), [EVM_MAINNET, EVM_SEPOLIA, SVM_DEVNET, SVM_MAINNET].sort());
  assert.deepEqual(Object.keys(X402_NETWORKS).sort(), [...X402_CAIP2].sort());
  assert.deepEqual(
    X402_CAIP2.map((caip2) => [caip2, X402_NETWORKS[caip2]]),
    X402_CAIP2.map((caip2) => [caip2, x402Network(caip2)]),
  );
});

test('each row names family, cluster, network and the label the cluster uses', () => {
  assert.deepEqual(x402Network(EVM_MAINNET), {
    family: 'evm', cluster: 'mainnet', network: 'base', label: 'mainnet',
  });
  assert.deepEqual(x402Network(EVM_SEPOLIA), {
    family: 'evm', cluster: 'testnet', network: 'base', label: 'sepolia',
  });
  assert.deepEqual(x402Network(SVM_MAINNET), {
    family: 'svm', cluster: 'mainnet', network: 'solana', label: 'mainnet',
  });
  assert.deepEqual(x402Network(SVM_DEVNET), {
    family: 'svm', cluster: 'testnet', network: 'solana', label: 'devnet',
  });
  for (const caip2 of X402_CAIP2) {
    const row = rowOf(caip2);
    assert.equal(row.label, clusterLabel(row.cluster, row.network), caip2);
    assert.ok(['evm', 'svm'].includes(row.family), caip2);
    assert.ok(['base', 'solana'].includes(row.network), caip2);
  }
});

test('every cluster network has an x402 row, and nothing else does', () => {
  for (const cluster of CLUSTERS) {
    for (const network of ['base', 'solana']) {
      const rows = X402_CAIP2.filter((c) => {
        const row = rowOf(c);
        return row.cluster === cluster && row.network === network;
      });
      assert.equal(rows.length, 1, `${cluster}/${network}`);
    }
  }
  for (const missing of ['eip155:1', 'eip155:84531', 'solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z', 'svm:mainnet', 'base', '']) {
    assert.equal(x402Network(missing), undefined, missing);
  }
  assert.equal(x402Network(undefined), undefined);
  assert.equal(x402Network({}), undefined);
});

test('rows are frozen so no caller can widen what is payable', () => {
  assert.ok(Object.isFrozen(X402_NETWORKS));
  assert.ok(Object.isFrozen(X402_CAIP2));
  const writable = /** @type {Record<string, { cluster: string }>} */ (
    /** @type {unknown} */ (X402_NETWORKS)
  );
  for (const caip2 of X402_CAIP2) {
    assert.ok(Object.isFrozen(writable[caip2]), caip2);
    assert.ok(Object.isFrozen(assetOf(caip2)), caip2);
    assert.throws(() => { writable[caip2].cluster = 'mainnet'; }, TypeError);
  }
  assert.throws(() => { writable['eip155:1'] = { cluster: 'mainnet' }; }, TypeError);
  assert.equal(writable['eip155:1'], undefined, 'and the refusal was not a silent write');
});

test('the asset table holds USDC on each chain with six decimals', () => {
  assert.deepEqual(x402Asset(EVM_MAINNET), {
    asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    decimals: 6,
    chainId: 8453,
    domain: { name: 'USD Coin', version: '2' },
  });
  assert.deepEqual(x402Asset(EVM_SEPOLIA), {
    asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    decimals: 6,
    chainId: 84532,
    domain: { name: 'USDC', version: '2' },
  });
  assert.deepEqual(x402Asset(SVM_MAINNET), {
    asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6,
  });
  assert.deepEqual(x402Asset(SVM_DEVNET), {
    asset: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU', decimals: 6,
  });
  assert.equal(x402Asset('eip155:1'), undefined);
  assert.equal(x402Asset(undefined), undefined);
});

test('the x402 asset facts agree with the cluster facts, so neither can drift', () => {
  for (const caip2 of X402_CAIP2) {
    const row = rowOf(caip2);
    const facts = factsFor(row.cluster);
    if (row.network === 'base') {
      assert.equal(assetOf(caip2).asset.toLowerCase(), facts.base.usdcAddress.toLowerCase(), caip2);
      assert.equal(chainId(caip2), facts.base.chainId, caip2);
      assert.equal(assetOf(caip2).chainId, facts.base.chainId, caip2);
    } else {
      assert.equal(assetOf(caip2).asset, facts.solana.usdcMint, caip2);
      assert.equal(chainId(caip2), undefined, caip2);
    }
  }
});

test('sameAsset accepts any casing of an EVM contract and rejects another one', () => {
  assert.equal(sameAsset(EVM_MAINNET, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), true);
  assert.equal(sameAsset(EVM_MAINNET, '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'), true);
  assert.equal(sameAsset(EVM_SEPOLIA, '0x036cbd53842c5426634e7929541ec2318f3dcf7e'), true);
  assert.equal(sameAsset(EVM_MAINNET, '0x036CbD53842c5426634e7929541eC2318f3dCF7e'), false);
  assert.equal(sameAsset(EVM_MAINNET, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02914'), false);
  assert.equal(sameAsset(EVM_MAINNET, ''), false);
  assert.equal(sameAsset(EVM_MAINNET, 'not-an-address'), false);
  assert.equal(sameAsset(EVM_MAINNET, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), false);
  assert.equal(sameAsset(EVM_MAINNET, undefined), false);
  assert.equal(sameAsset('eip155:1', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), false);
});

test('sameAsset compares SPL mints exactly, because base58 is case-sensitive', () => {
  assert.equal(sameAsset(SVM_DEVNET, '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'), true);
  assert.equal(sameAsset(SVM_MAINNET, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), true);
  assert.equal(sameAsset(SVM_DEVNET, '4zmmcsrt5ri5x14gagxhahii3gnpaeerypjgzjdncdu'), false);
  assert.equal(sameAsset(SVM_DEVNET, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'), false);
  assert.equal(sameAsset(SVM_DEVNET, ' 4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU'), false);
  assert.equal(sameAsset(SVM_DEVNET, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), false);
  assert.equal(sameAsset(SVM_DEVNET, { toString: () => '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU' }), false);
});

test('no file under src/x402/ names an endpoint, a URL or an RPC host', () => {
  const root = join(process.cwd(), 'src', 'x402');
  /** @type {string[]} */
  const files = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else files.push(path);
    }
  };
  walk(root);
  assert.ok(files.length >= 8, `expected the client modules, found ${files.length}`);
  for (const path of files) {
    const source = readFileSync(path, 'utf8');
    assert.equal(source.match(/https?:\/\/|wss?:\/\/|\.solana\.com|\.base\.org|api\.|localhost/g), null, path);
    assert.equal(/@x402|x402-foundation/.test(source), false, path);
    assert.equal(/X-PAYMENT/.test(source), false, path);
  }
});
