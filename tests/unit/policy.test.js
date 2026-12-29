import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadPolicy } from '../../src/policy/load.mjs';
import { checkGuards } from '../../src/policy/guard.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { PolicyDenied, UsageError } from '../../src/shared/errors.mjs';
import { policyPath } from '../../src/shared/paths.mjs';

/** A fresh, isolated home per test; the real home is never used. */
function tempHome() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-policy-'));
}

/** @returns {Record<string, any>} */
function validPolicy() {
  return {
    cluster: 'testnet',
    mode: 'confirm',
    solana: {
      SOL: { maxPerSend: '0.000000001', maxPerDay: '2.5' },
      USDC: { maxPerSend: '1.25', maxPerDay: '10' },
    },
    base: {
      ETH: { maxPerSend: '0.1', maxPerDay: '1' },
      USDC: { maxPerSend: '3', maxPerDay: '4.000001' },
    },
  };
}

/** @param {string} home @param {unknown} value @returns {string} */
function writePolicy(home, value) {
  const path = policyPath(home);
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
  return path;
}

/** @param {() => unknown} fn @param {string} path @param {string} [needle] */
function assertUsage(fn, path, needle) {
  assert.throws(fn, (e) => {
    assert.ok(e instanceof UsageError);
    assert.equal(exitCodeFor(e), 2);
    assert.ok(e.message.includes(path), e.message);
    if (needle !== undefined) assert.ok(e.message.includes(needle), e.message);
    return true;
  });
}

test('loads all four assets with per-asset bigint limits', () => {
  const home = tempHome();
  writePolicy(home, validPolicy());
  const policy = loadPolicy(home);
  assert.deepEqual(policy, {
    cluster: 'testnet',
    legacyLayout: false,
    mode: 'confirm',
    solana: {
      SOL: { maxPerSend: 1n, maxPerDay: 2_500_000_000n },
      USDC: { maxPerSend: 1_250_000n, maxPerDay: 10_000_000n },
    },
    base: {
      ETH: { maxPerSend: 100_000_000_000_000_000n, maxPerDay: 1_000_000_000_000_000_000n },
      USDC: { maxPerSend: 3_000_000n, maxPerDay: 4_000_001n },
    },
  });
  assert.equal(typeof policy.solana.USDC.maxPerSend, 'bigint');
});

test('requires a cluster and rejects an unknown value naming the field and path', () => {
  const home = tempHome();
  const path = policyPath(home);
  const withMainnet = { ...validPolicy(), cluster: 'mainnet' };
  writeFileSync(path, `${JSON.stringify(withMainnet)}\n`);
  const mainnet = loadPolicy(home);
  assert.equal(mainnet.cluster, 'mainnet');
  assert.equal(mainnet.legacyLayout, false);
  assert.deepEqual(mainnet.solana, {
    SOL: { maxPerSend: 1n, maxPerDay: 2500000000n },
    USDC: { maxPerSend: 1250000n, maxPerDay: 10000000n },
  });

  const bad = { ...validPolicy(), cluster: 'devnet' };
  writeFileSync(path, `${JSON.stringify(bad)}\n`);
  assertUsage(() => loadPolicy(home), path, 'cluster');
});

test('reads a policy without a cluster as testnet in memory and leaves the file alone', () => {
  const home = tempHome();
  const path = policyPath(home);
  const legacy = validPolicy();
  delete legacy.cluster; // a 0.2.x policy has no cluster
  const bytes = `${JSON.stringify(legacy, null, 2)}\n`;
  writeFileSync(path, bytes);
  const policy = loadPolicy(home);
  assert.equal(policy.cluster, 'testnet');
  assert.equal(policy.legacyLayout, true);
  assert.deepEqual(policy.solana, {
    SOL: { maxPerSend: 1n, maxPerDay: 2500000000n },
    USDC: { maxPerSend: 1250000n, maxPerDay: 10000000n },
  });
  assert.equal(readFileSync(path, 'utf8'), bytes);
});

test('accepts both modes', () => {
  for (const mode of ['confirm', 'auto']) {
    const home = tempHome();
    const value = validPolicy();
    value.mode = mode;
    writePolicy(home, value);
    assert.equal(loadPolicy(home).mode, mode);
  }
});

test('a missing or malformed file is a usage error naming the path', () => {
  const home = tempHome();
  const path = policyPath(home);
  assertUsage(() => loadPolicy(home), path);
  writePolicy(home, '{"mode":');
  assertUsage(() => loadPolicy(home), path);
  writePolicy(home, '[]');
  assertUsage(() => loadPolicy(home), path);
});

test('missing and invalid mode are usage errors naming the field', () => {
  const home = tempHome();
  const path = policyPath(home);
  const value = validPolicy();
  delete value.mode;
  writePolicy(home, value);
  assertUsage(() => loadPolicy(home), path, 'mode');
  value.mode = 'sometimes';
  writePolicy(home, value);
  assertUsage(() => loadPolicy(home), path, 'mode');
});

test('missing asset and missing limit key name the exact key', () => {
  const home = tempHome();
  const path = policyPath(home);
  let value = validPolicy();
  delete value.solana.USDC;
  writePolicy(home, value);
  assertUsage(() => loadPolicy(home), path, 'solana.USDC');
  value = validPolicy();
  delete value.base.ETH.maxPerDay;
  writePolicy(home, value);
  assertUsage(() => loadPolicy(home), path, 'base.ETH.maxPerDay');
});

test('non-decimal limits are usage errors', () => {
  /** @type {Array<(p: any) => void>} */
  const cases = [
    (p) => { p.solana.SOL.maxPerSend = 5; },
    (p) => { p.solana.SOL.maxPerSend = '1e3'; },
    (p) => { p.solana.SOL.maxPerSend = '-1'; },
    (p) => { p.solana.SOL.maxPerSend = '0.0000000001'; },
  ];
  for (const mutate of cases) {
    const home = tempHome();
    const value = validPolicy();
    mutate(value);
    writePolicy(home, value);
    assertUsage(() => loadPolicy(home), policyPath(home), 'solana.SOL.maxPerSend');
  }
});

test('a closed zero policy loads and denies the first send', () => {
  const home = tempHome();
  const path = policyPath(home);
  const zero = { maxPerSend: '0', maxPerDay: '0' };
  writePolicy(home, {
    mode: 'confirm',
    solana: { SOL: zero, USDC: zero },
    base: { ETH: zero, USDC: zero },
  });
  const policy = loadPolicy(home);
  assert.deepEqual(policy.solana.SOL, { maxPerSend: 0n, maxPerDay: 0n });
  assert.throws(
    () => checkGuards({
      policy, policyPath: path, network: 'solana', asset: 'SOL', amount: 1n,
      fee: 0n, isNative: true, nativeBalance: 1_000n, tokenBalance: 0n, spentToday: 0n,
      address: 'test-address',
    }),
    (e) => e instanceof PolicyDenied && e.reason === 'per-send-limit'
      && e.message.includes(path) && e.message.includes('solana.SOL.maxPerSend'),
  );
});
