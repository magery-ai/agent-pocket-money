import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signedRow } from '../../src/ledger/schema.mjs';
import { findOpenMatch, reBroadcastResult } from '../../src/ops/send-match.mjs';

const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const NOW = new Date('2026-12-11T12:00:00.000Z');
const TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';

/** @param {{ cluster?: 'testnet' | 'mainnet' }} [overrides] */
function row(overrides = {}) {
  return signedRow({
    id: ID_A,
    ts: NOW.toISOString(),
    cluster: overrides.cluster ?? 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1',
    to: TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-a',
    raw: 'raw',
  });
}

/** @param {'testnet' | 'mainnet'} cluster */
function target(cluster) {
  return /** @type {import('../../src/ops/send-match.mjs').Target} */ ({
    cluster, network: 'solana', asset: 'USDC', to: TO, units: 1_000_000n, decimals: 6,
  });
}

test('findOpenMatch never reuses a row from the other cluster', () => {
  const rows = [row({ cluster: 'testnet' })];
  assert.equal(findOpenMatch(rows, target('mainnet'), NOW), null);
  assert.equal(findOpenMatch(rows, target('testnet'), NOW)?.id, ID_A);
  const mainnetRows = [row({ cluster: 'mainnet' })];
  assert.equal(findOpenMatch(mainnetRows, target('testnet'), NOW), null);
  assert.equal(findOpenMatch(mainnetRows, target('mainnet'), NOW)?.id, ID_A);
});

test('reBroadcastResult carries the row cluster', () => {
  assert.equal(reBroadcastResult(row({ cluster: 'mainnet' })).cluster, 'mainnet');
});
