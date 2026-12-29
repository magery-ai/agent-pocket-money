import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base, baseSepolia } from 'viem/chains';
import {
  CLUSTERS,
  DEFAULT_CLUSTER,
  assertCluster,
  clusterLabel,
  factsFor,
  isCluster,
} from '../../src/net/cluster.mjs';
import { UsageError } from '../../src/shared/errors.mjs';

test('pins testnet and mainnet to exactly the spec facts', () => {
  const testnet = factsFor('testnet');
  assert.equal(testnet.solana.rpcUrl, 'https://api.devnet.solana.com');
  assert.equal(testnet.solana.usdcMint, '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU');
  assert.equal(testnet.base.rpcUrl, 'https://sepolia.base.org');
  assert.equal(testnet.base.chainId, 84532);
  assert.equal(testnet.base.chain, baseSepolia);
  assert.equal(testnet.base.usdcAddress, '0x036cbd53842c5426634e7929541ec2318f3dcf7e');

  const mainnet = factsFor('mainnet');
  assert.equal(mainnet.solana.rpcUrl, 'https://api.mainnet-beta.solana.com');
  assert.equal(mainnet.solana.usdcMint, 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
  assert.equal(mainnet.base.rpcUrl, 'https://mainnet.base.org');
  assert.equal(mainnet.base.chainId, 8453);
  assert.equal(mainnet.base.chain, base);
  assert.equal(mainnet.base.usdcAddress, '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913');
});

test('rejects anything that is not a cluster and labels each network', () => {
  assert.deepEqual(CLUSTERS, ['testnet', 'mainnet']);
  assert.equal(DEFAULT_CLUSTER, 'testnet');
  assert.equal(isCluster('testnet'), true);
  assert.equal(isCluster('devnet'), false);
  assert.equal(assertCluster('mainnet'), 'mainnet');
  assert.throws(() => assertCluster('devnet'), (e) => e instanceof UsageError && e.code === undefined);
  assert.equal(clusterLabel('testnet', 'solana'), 'devnet');
  assert.equal(clusterLabel('testnet', 'base'), 'sepolia');
  assert.equal(clusterLabel('mainnet', 'solana'), 'mainnet');
  assert.equal(clusterLabel('mainnet', 'base'), 'mainnet');
});
