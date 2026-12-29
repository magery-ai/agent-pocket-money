import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkGuards } from '../../src/policy/guard.mjs';
import { PolicyDenied, InsufficientFunds } from '../../src/shared/errors.mjs';

const policy = {
  mode: 'auto',
  solana: { SOL: { maxPerSend: 500n, maxPerDay: 1000n }, USDC: { maxPerSend: 2000n, maxPerDay: 5000n } },
  base: { ETH: { maxPerSend: 0n, maxPerDay: 0n }, USDC: { maxPerSend: 0n, maxPerDay: 0n } },
};

/** A fresh path per test: the guard is pure, but no test touches the real home. */
function tempPolicyPath() {
  return join(mkdtempSync(join(tmpdir(), 'agent-pocket-money-guard-')), 'policy.json');
}

/** @param {string} policyPath */
function solInput(policyPath) {
  return {
    policy,
    policyPath,
    network: 'solana',
    asset: 'SOL',
    fee: 5n,
    isNative: true,
    nativeBalance: 10_000n,
    tokenBalance: 0n,
    spentToday: 0n,
    address: '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT',
  };
}

/** @param {string} policyPath */
function usdcInput(policyPath) {
  return {
    ...solInput(policyPath),
    asset: 'USDC',
    isNative: false,
    nativeBalance: 10n,
    tokenBalance: 1_000n,
  };
}

test('per-send runs before daily before funds', () => {
  const base = solInput(tempPolicyPath());
  assert.throws(
    () => checkGuards({ ...base, amount: 501n, spentToday: 700n, nativeBalance: 0n }),
    (e) => e instanceof PolicyDenied && e.reason === 'per-send-limit'
      && e.message.includes(base.policyPath) && e.message.includes('solana.SOL.maxPerSend'),
  );
  assert.throws(
    () => checkGuards({ ...base, amount: 400n, spentToday: 700n, nativeBalance: 0n }),
    (e) => e instanceof PolicyDenied && e.reason === 'daily-limit',
  );
  assert.throws(
    () => checkGuards({ ...base, amount: 400n, nativeBalance: 404n }),
    (e) => e instanceof InsufficientFunds && e.reason === 'insufficient-funds',
  );
});

test('token send checks token amount and the native fee separately', () => {
  const base = usdcInput(tempPolicyPath());
  assert.throws(
    () => checkGuards({ ...base, amount: 1_001n }),
    (e) => e instanceof InsufficientFunds && /USDC/.test(e.message),
  );
  assert.throws(
    () => checkGuards({ ...base, amount: 100n, nativeBalance: 4n }),
    (e) => e instanceof InsufficientFunds && /SOL/.test(e.message),
  );
  assert.doesNotThrow(() => checkGuards({ ...base, amount: 100n }));
});

test('equal to a limit is allowed, including the exact balances', () => {
  const base = solInput(tempPolicyPath());
  assert.doesNotThrow(() => checkGuards({
    ...base, amount: 500n, spentToday: 500n, nativeBalance: 505n,
  }));
  const token = usdcInput(tempPolicyPath());
  assert.doesNotThrow(() => checkGuards({
    ...token, amount: 1_000n, spentToday: 4_000n, tokenBalance: 1_000n, nativeBalance: 5n,
  }));
});

test('the fee is never part of the daily budget', () => {
  const base = solInput(tempPolicyPath());
  assert.doesNotThrow(() => checkGuards({
    ...base, amount: 400n, fee: 500n, spentToday: 600n, nativeBalance: 900n,
  }));
  assert.throws(
    () => checkGuards({ ...base, amount: 401n, spentToday: 600n }),
    (e) => e instanceof PolicyDenied && e.reason === 'daily-limit',
  );
});

test('a closed zero policy denies the very first base unit', () => {
  const closed = {
    mode: 'confirm',
    solana: { SOL: { maxPerSend: 0n, maxPerDay: 0n }, USDC: { maxPerSend: 0n, maxPerDay: 0n } },
    base: { ETH: { maxPerSend: 0n, maxPerDay: 0n }, USDC: { maxPerSend: 0n, maxPerDay: 0n } },
  };
  const base = solInput(tempPolicyPath());
  assert.throws(
    () => checkGuards({ ...base, policy: closed, amount: 1n, fee: 0n }),
    (e) => e instanceof PolicyDenied && e.reason === 'per-send-limit'
      && e.message.includes('solana.SOL.maxPerSend'),
  );
});

test('each denial names the exact key and the path', () => {
  const base = solInput(tempPolicyPath());
  assert.throws(
    () => checkGuards({ ...base, amount: 400n, spentToday: 700n }),
    (e) => e instanceof PolicyDenied && e.message.includes(base.policyPath)
      && e.message.includes('solana.SOL.maxPerDay'),
  );
  const token = usdcInput(tempPolicyPath());
  assert.throws(
    () => checkGuards({ ...token, amount: 2_001n }),
    (e) => e instanceof PolicyDenied && e.message.includes(token.policyPath)
      && e.message.includes('solana.USDC.maxPerSend'),
  );
});

test('base sends name ETH for the native asset and the fee', () => {
  const open = { maxPerSend: 500n, maxPerDay: 1000n };
  const basePolicy = { ...policy, base: { ETH: open, USDC: open } };
  const native = {
    ...solInput(tempPolicyPath()), policy: basePolicy, network: 'base', asset: 'ETH',
  };
  assert.throws(
    () => checkGuards({ ...native, amount: 400n, nativeBalance: 404n }),
    (e) => e instanceof InsufficientFunds && /ETH/.test(e.message),
  );
  const token = {
    ...usdcInput(tempPolicyPath()), policy: basePolicy, network: 'base', asset: 'USDC',
  };
  assert.throws(
    () => checkGuards({ ...token, amount: 100n, nativeBalance: 4n }),
    (e) => e instanceof InsufficientFunds && /ETH/.test(e.message),
  );
});

test('every funds branch carries amount, fee, balance, shortfall and address', () => {
  const address = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
  const native = { ...solInput(tempPolicyPath()), address };
  assert.throws(
    () => checkGuards({ ...native, amount: 400n, nativeBalance: 404n }),
    (e) => {
      assert.ok(e instanceof InsufficientFunds);
      assert.deepEqual(e.detail, {
        asset: 'SOL',
        amount: '400',
        fee: '5',
        balance: '404',
        shortfall: '1',
        address,
      });
      assert.match(e.message, /shortfall 1 SOL base units/);
      assert.ok(e.message.includes(address));
      return true;
    },
  );

  const token = { ...usdcInput(tempPolicyPath()), address };
  assert.throws(
    () => checkGuards({ ...token, amount: 1_001n }),
    (e) => {
      assert.ok(e instanceof InsufficientFunds);
      assert.deepEqual(e.detail, {
        asset: 'USDC',
        amount: '1001',
        fee: '5',
        balance: '1000',
        shortfall: '1',
        address,
      });
      assert.match(e.message, /shortfall 1 USDC base units/);
      assert.ok(e.message.includes(address));
      return true;
    },
  );

  const feeOnly = { ...usdcInput(tempPolicyPath()), address };
  assert.throws(
    () => checkGuards({ ...feeOnly, amount: 100n, nativeBalance: 4n }),
    (e) => {
      assert.ok(e instanceof InsufficientFunds);
      assert.deepEqual(e.detail, {
        asset: 'SOL',
        amount: '100',
        fee: '5',
        balance: '4',
        shortfall: '1',
        address,
      });
      assert.match(e.message, /shortfall 1 SOL base units/);
      assert.ok(e.message.includes(address));
      return true;
    },
  );
});
