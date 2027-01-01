import { chmodSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { approvePending, createPending } from '../../src/ledger/pending.mjs';
import { clusterKeyPath, pendingDir, policyPath } from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeFakeAdapter } from './fake-adapter.mjs';

export const DAY = '2026-12-12';
export const NOW = new Date(`${DAY}T12:00:00.000Z`);
export const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
export const BASE_TO = `0x${'ab'.repeat(20)}`;
export const SOLANA_KEY = 'aa'.repeat(32);
export const BASE_KEY = 'bb'.repeat(32);
export const REQUEST_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
export const PAY_URL = 'https://api.example.com/premium';
export const SECOND_REQUEST_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAW';

export const OPEN_POLICY = {
  cluster: 'testnet',
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '1', maxPerDay: '10' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
  base: {
    ETH: { maxPerSend: '1', maxPerDay: '10' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
};

export const AUTO_POLICY = { ...OPEN_POLICY, mode: 'auto' };

/**
 * Hand-edit the policy exactly as the design says a human does: drop the
 * read-only bit, write, restore `0444` (§6.1).
 *
 * @param {string} home
 * @param {Record<string, unknown>} policy
 * @returns {void}
 */
export function writePolicy(home, policy) {
  const path = policyPath(home);
  if (existsSync(path)) chmodSync(path, 0o644);
  writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`);
  chmodSync(path, 0o444);
}

/**
 * @param {string} home
 * @param {{ solana?: string, base?: string }} [keys]
 * @returns {void}
 */
export function seedKeys(home, keys = {}) {
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), keys.solana ?? SOLANA_KEY);
  writeKeyFile(clusterKeyPath(home, 'testnet', 'base'), keys.base ?? BASE_KEY);
}

/**
 * @param {{ solana?: Partial<import('./fake-adapter.mjs').FakeOptions>,
 *   base?: Partial<import('./fake-adapter.mjs').FakeOptions> }} [options]
 */
export function fakeAdapters(options = {}) {
  return {
    solana: makeFakeAdapter({
      network: 'solana', balances: { SOL: '1', USDC: '100' }, ...options.solana,
    }),
    base: makeFakeAdapter({
      network: 'base', balances: { ETH: '1', USDC: '100' }, ...options.base,
    }),
  };
}

/** @returns {{ sinks: { stdout: (text: string) => void, stderr: (text: string) => void }, out: () => string, err: () => string }} */
export function captureIo() {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  return {
    sinks: { stdout: (text) => out.push(text), stderr: (text) => err.push(text) },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

/**
 * The pending request filenames, without a read of their contents.
 *
 * @param {string} home
 * @returns {string[]}
 */
export function pendingFiles(home) {
  try {
    return readdirSync(pendingDir(home)).filter((name) => name.endsWith('.json')).sort();
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * One Base/USDC confirm-mode request, the fixture every pending-based
 * adversarial test shares. The amount and id are caller-chosen; approval is
 * optional so a test can observe the unapproved state first.
 *
 * @param {string} home
 * @param {{ id?: string, amount?: string, approved?: boolean }} [options]
 * @returns {import('../../src/ledger/pending.mjs').PendingRequest}
 */
export function createBasePending(home, options = {}) {
  const { id = REQUEST_ID, amount = '1.25', approved = false } = options;
  const row = createPending(home, {
    id,
    now: NOW,
    intent: { cluster: 'testnet', network: 'base', asset: 'USDC', to: BASE_TO, amount },
    feeEstimate: '0.0001',
    feeAsset: 'ETH',
    policyMode: 'confirm',
  });
  if (approved) approvePending(home, id, NOW);
  return row;
}

/**
 * One Base/USDC x402 request: the same file, code and TTL as a send, plus the endpoint
 * the consent was given for and the `'0'` fee the seller pays for.
 *
 * @param {string} home
 * @param {{ id?: string, amount?: string, approved?: boolean, url?: string,
 *   method?: 'GET' | 'POST', to?: string }} [options]
 * @returns {import('../../src/ledger/pending.mjs').PendingRequest}
 */
export function createX402Pending(home, options = {}) {
  const {
    id = REQUEST_ID, amount = '0.05', approved = false, url = PAY_URL, method = 'GET', to = BASE_TO,
  } = options;
  const row = createPending(home, {
    id,
    now: NOW,
    intent: { cluster: 'testnet', network: 'base', asset: 'USDC', to, amount },
    feeEstimate: '0',
    feeAsset: 'ETH',
    policyMode: 'confirm',
    request: { kind: 'x402', host: new URL(url).host, url, method },
  });
  if (approved) approvePending(home, id, NOW);
  return row;
}

/**
 * A fake terminal that yields exactly one line, for `approve` in tests.
 *
 * @param {string} text
 * @returns {Readable & { isTTY?: boolean }}
 */
export function ttyStdin(text) {
  return Object.assign(Readable.from([text]), { isTTY: true });
}

/**
 * A never-ending, never-readable stdin. A command that reads it would hang,
 * so a passing dispatch proves `send` leaves stdin alone (§7 invariant 15).
 *
 * @returns {Readable & { isTTY?: boolean }}
 */
export function idleStdin() {
  return Object.assign(new Readable({ read() {} }), { isTTY: false });
}
