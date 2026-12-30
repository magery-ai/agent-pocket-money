import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  errorEnvelope,
  errorMessage,
  renderApproveDone,
  renderApprovePrompt,
  renderBalanceHuman,
  renderBalanceJson,
  renderCancelHuman,
  renderCancelJson,
  renderCreateHuman,
  renderHistoryHuman,
  renderHistoryJson,
  renderImportHuman,
  renderPendingHuman,
  renderPendingJson,
  renderPolicyHuman,
  renderPolicyJson,
  renderReceiveHuman,
  renderSendHuman,
  renderSendJson,
  renderStatusHuman,
  renderStatusJson,
  resultObject,
} from '../../src/cli/render.mjs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { appendRow } from '../../src/ledger/append.mjs';
import { revokedRow, settledRow, signedRow } from '../../src/ledger/schema.mjs';
import { createWallet } from '../../src/ops/create.mjs';
import { importKey } from '../../src/ops/import.mjs';
import { showBalance } from '../../src/ops/balance.mjs';
import { showPolicy } from '../../src/ops/policy.mjs';
import {
  ApprovalRequired,
  ApprovalUnusable,
  InsufficientFunds,
  InternalError,
  PolicyDenied,
  Reverted,
  UnknownOutcome,
} from '../../src/shared/errors.mjs';
import { clusterKeyPath, policyPath } from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

const DAY = '2026-12-12';
/** 19:48 UTC leaves exactly 4h 12m until the reset. */
const NOW = new Date(`${DAY}T19:48:00.000Z`);
const RESETS = '4h 12m';
const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const REQUEST = '01J8Z...';
const TO = '9yP...';
const EXPIRES = '2026-12-11T12:15:00.000Z';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-render-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** A fresh directory for an imported key file. */
function tempDir() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-render-key-'));
}

/** Deterministic, offline adapters with the sample balances. */
function fakeAdapters() {
  return {
    solana: makeFakeAdapter({ network: 'solana', balances: { SOL: '0.42', USDC: '3.2' } }),
    base: makeFakeAdapter({ network: 'base', balances: { ETH: '0.001', USDC: '3.2' } }),
  };
}

/** @param {string} home */
function seedKeys(home) {
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), SOLANA_KEY);
  writeKeyFile(clusterKeyPath(home, 'testnet', 'base'), BASE_KEY);
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writePolicy(home, policy) {
  const path = policyPath(home);
  writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`);
  chmodSync(path, 0o444);
}

const OPEN_POLICY = {
  cluster: 'testnet',
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '0.5' },
    USDC: { maxPerSend: '4', maxPerDay: '5' },
  },
  base: {
    ETH: { maxPerSend: '0.001', maxPerDay: '0.002' },
    USDC: { maxPerSend: '4', maxPerDay: '5' },
  },
};

const SAMPLE_POLICY = {
  cluster: 'testnet',
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '2', maxPerDay: '5' },
  },
  base: {
    ETH: { maxPerSend: '0.002', maxPerDay: '0.004' },
    USDC: { maxPerSend: '2', maxPerDay: '5' },
  },
};

const CLOSED_POLICY = {
  cluster: 'testnet',
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0', maxPerDay: '0' },
    USDC: { maxPerSend: '0', maxPerDay: '0' },
  },
  base: {
    ETH: { maxPerSend: '0', maxPerDay: '0' },
    USDC: { maxPerSend: '0', maxPerDay: '0' },
  },
};

/**
 * @param {Partial<import('../../src/ledger/schema.mjs').SignedFields>} [overrides]
 * @returns {import('../../src/ledger/schema.mjs').SignedRow}
 */
function signedFor(overrides = {}) {
  return signedRow(/** @type {import('../../src/ledger/schema.mjs').SignedFields} */ ({
    id: ID_A,
    ts: `${DAY}T08:00:00.000Z`,
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    to: TO,
    fee: '0.000005',
    feeAsset: 'SOL',
    hash: 'sig-a',
    raw: 'raw-bytes',
    ...overrides,
  }));
}

test('create prints the exact §8.1 block including the human chmod ritual', async () => {
  const home = tempHome();
  const result = await createWallet({ cluster: 'testnet', home, adapters: fakeAdapters() });

  const block = renderCreateHuman(result);

  assert.equal(block, `${result.humanLines.join('\n')}\n`);
  assert.equal(block, [
    'cluster: testnet',
    `solana (devnet):  ${result.addresses.solana}`,
    `base   (sepolia): ${result.addresses.base}`,
    `policy: ${policyPath(home)}`,
    'mode:   confirm (closed until the limits are set)',
    '',
    'The key files are the only copy; copy them yourself, keeping mode 0600.',
    '',
    'to set a limit:',
    `  chmod 0644 ${policyPath(home)}`,
    '  write the JSON',
    `  chmod 0444 ${policyPath(home)}`,
    '',
  ].join('\n'));
});

test('import prints the network label, the address and the key path', async () => {
  const home = tempHome();
  const dir = tempDir();
  const hex = 'ab'.repeat(32);
  const source = join(dir, 'source.key');
  writeFileSync(source, hex, { mode: 0o600 });
  chmodSync(source, 0o600);
  const adapters = fakeAdapters();

  const result = await importKey({ cluster: 'testnet', home, network: 'base', keyFile: source, adapters });

  assert.equal(renderImportHuman(result), [
    'cluster: testnet',
    'imported: base (sepolia)',
    `address:  ${adapters.base.addressOf(hex)}`,
    `key file: ${clusterKeyPath(home, 'testnet', 'base')}`,
    '',
  ].join('\n'));
});

test('receive prints the network label and the address on one line', () => {
  assert.equal(renderReceiveHuman({
    cluster: 'testnet', network: 'solana', address: '7xKX',
    keyPath: '/tmp/solana.key', legacy: false,
  }), 'solana (devnet): 7xKX\n');
});

test('receive notes a legacy key path when the address came from the 0.2.x layout', () => {
  assert.equal(renderReceiveHuman({
    cluster: 'testnet', network: 'solana', address: '7xKX',
    keyPath: '/tmp/keys/solana.key', legacy: true,
  }), 'solana (devnet): 7xKX\nkey: legacy path /tmp/keys/solana.key (testnet)\n');
});

test('balance pads amounts to two fraction digits and prints the exact block', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);

  const view = await showBalance({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.equal(renderBalanceHuman(view), [
    'cluster: testnet',
    'solana (devnet)',
    `  SOL  0.42 / 0.50 left (resets in ${RESETS})`,
    `  USDC 3.20 / 5.00 left (resets in ${RESETS})`,
    'base (sepolia)',
    `  ETH  0.001 / 0.002 left (resets in ${RESETS})`,
    `  USDC 3.20 / 5.00 left (resets in ${RESETS})`,
    '',
  ].join('\n'));
});

test('balance JSON keeps canonical balances and the stable §8.1 shape', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);

  const view = await showBalance({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.deepEqual(renderBalanceJson(view), {
    cluster: 'testnet',
    networks: [
      {
        network: 'solana',
        assets: [
          { symbol: 'SOL', balance: '0.42', remainingToday: '0.5', resetsIn: RESETS },
          { symbol: 'USDC', balance: '3.2', remainingToday: '5', resetsIn: RESETS },
        ],
      },
      {
        network: 'base',
        assets: [
          { symbol: 'ETH', balance: '0.001', remainingToday: '0.002', resetsIn: RESETS },
          { symbol: 'USDC', balance: '3.2', remainingToday: '5', resetsIn: RESETS },
        ],
      },
    ],
  });
});

test('a closed limit prints exactly 0.00 / 0.00 left (closed) and never a countdown', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, CLOSED_POLICY);

  const view = await showBalance({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });
  const block = renderBalanceHuman(view);

  assert.equal(block, [
    'cluster: testnet',
    'solana (devnet)',
    '  SOL  0.00 / 0.00 left (closed)',
    '  USDC 0.00 / 0.00 left (closed)',
    'base (sepolia)',
    '  ETH  0.00 / 0.00 left (closed)',
    '  USDC 0.00 / 0.00 left (closed)',
    '',
  ].join('\n'));
  assert.equal(block.includes('resets in'), false);

  const json = renderBalanceJson(view);
  assert.equal(json.networks[0]?.assets[0]?.balance, '0.42');
});

test('an open signed row appends its note and keeps the note amount canonical (R14)', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  appendRow(home, signedFor({ amount: '0.5', hash: 'sig-note' }));

  const view = await showBalance({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });
  const block = renderBalanceHuman(view);

  assert.match(block, /  USDC 3\.20 \/ 4\.50 left \(resets in 4h 12m\)/);
  assert.equal(block.endsWith(
    "note: 1 unresolved send holds 0.5 of today's limit; run `status sig-note`\n",
  ), true);
});

test('policy prints every limit, remaining budget, keys and the human ritual', () => {
  const home = tempHome();
  writePolicy(home, SAMPLE_POLICY);
  appendRow(home, signedFor({ id: ID_A, asset: 'SOL', amount: '0.58' }));
  appendRow(home, signedFor({ id: ID_B, amount: '1.25' }));
  appendRow(home, signedFor({
    id: '01ARZ3NDEKTSV4RRFFQ69G5FAX',
    network: 'base', asset: 'ETH', amount: '0.003', fee: '0.0001', feeAsset: 'ETH',
  }));
  appendRow(home, signedFor({
    id: '01ARZ3NDEKTSV4RRFFQ69G5FAY',
    network: 'base', asset: 'USDC', amount: '1.25', fee: '0.0001', feeAsset: 'ETH',
  }));

  const view = showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });
  const path = policyPath(home);

  assert.equal(renderPolicyHuman(view), [
    `policy: ${path}`,
    'cluster: testnet',
    'mode:   confirm',
    '',
    'solana',
    '  SOL   maxPerSend 0.50   maxPerDay 1.00   left 0.42',
    '  USDC  maxPerSend 2.00   maxPerDay 5.00   left 3.75',
    'base',
    '  ETH   maxPerSend 0.002  maxPerDay 0.004  left 0.001',
    '  USDC  maxPerSend 2.00   maxPerDay 5.00   left 3.75',
    '',
    'to change a limit, write the JSON at:',
    `  ${path}`,
    '  keys: solana.SOL.maxPerSend, solana.SOL.maxPerDay,',
    '        solana.USDC.maxPerSend, solana.USDC.maxPerDay,',
    '        base.ETH.maxPerSend, base.ETH.maxPerDay,',
    '        base.USDC.maxPerSend, base.USDC.maxPerDay',
    'to write a limit:',
    `  chmod 0644 ${path}`,
    '  write the JSON',
    `  chmod 0444 ${path}`,
    '',
  ].join('\n'));
});

test('a legacy policy reads as testnet and prints the legacy layout line', () => {
  const home = tempHome();
  const legacy = /** @type {Record<string, unknown>} */ ({ ...SAMPLE_POLICY });
  delete legacy.cluster;
  writePolicy(home, legacy);

  const view = showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.equal(view.cluster, 'testnet');
  assert.equal(view.legacyLayout, true);
  assert.deepEqual(renderPolicyHuman(view).split('\n').slice(0, 4), [
    `policy: ${policyPath(home)}`,
    'cluster: testnet',
    'mode:   confirm',
    'policy: legacy layout, read as testnet',
  ]);
  assert.equal(renderPolicyJson(view).cluster, 'testnet');
});

test('a closed policy asset prints left 0.00 (closed)', () => {
  const home = tempHome();
  writePolicy(home, {
    ...SAMPLE_POLICY,
    base: { ...SAMPLE_POLICY.base, ETH: { maxPerSend: '0.001', maxPerDay: '0' } },
  });

  const view = showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.match(renderPolicyHuman(view),
    /  ETH   maxPerSend 0\.001  maxPerDay 0\.00   left 0\.00 \(closed\)/);
});

test('policy JSON is exactly mode, path, cluster, limits and remainingToday', () => {
  const home = tempHome();
  writePolicy(home, SAMPLE_POLICY);

  const view = showPolicy({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW });

  assert.deepEqual(renderPolicyJson(view), {
    mode: view.mode,
    path: view.path,
    cluster: view.cluster,
    limits: view.limits,
    remainingToday: view.remainingToday,
  });
});

test('history prints oldest first, resolving each outcome to the signed terms', () => {
  const rows = [
    signedFor({ id: ID_A, ts: '2026-12-11T11:58:00.000Z', raw: 'secret-raw' }),
    settledRow({ id: ID_B, ts: '2026-12-11T11:58:04.000Z', ref: ID_A, hash: 'sig-a' }),
  ];

  assert.equal(renderHistoryHuman({ rows }), [
    '2026-12-11T11:58:00.000Z  solana  USDC  1.25  to 9yP...  signed',
    '2026-12-11T11:58:04.000Z  solana  USDC  1.25  to 9yP...  settled',
    '',
  ].join('\n'));
});

test('history JSON redacts raw signed bytes', () => {
  const rows = [signedFor({ raw: 'secret-raw' })];

  const json = renderHistoryJson({ rows });

  assert.equal(json.rows.length, 1);
  assert.equal('raw' in (json.rows[0] ?? {}), false);
  assert.equal(JSON.stringify(json).includes('secret-raw'), false);
});

test('history with allClusters prints a leading cluster column for every row', () => {
  const rows = [
    signedFor({ id: ID_A, cluster: 'testnet', ts: '2026-12-11T11:58:00.000Z', raw: 'secret-raw' }),
    signedFor({
      id: ID_B, cluster: 'mainnet', ts: '2026-12-11T11:58:02.000Z', hash: 'sig-b',
    }),
    settledRow({ id: '01ARZ3NDEKTSV4RRFFQ69G5FAX', ts: '2026-12-11T11:58:04.000Z', ref: ID_A, hash: 'sig-a' }),
  ];

  assert.equal(renderHistoryHuman({ rows, allClusters: true }), [
    '2026-12-11T11:58:00.000Z  testnet  solana  USDC  1.25  to 9yP...  signed',
    '2026-12-11T11:58:02.000Z  mainnet  solana  USDC  1.25  to 9yP...  signed',
    '2026-12-11T11:58:04.000Z  testnet  solana  USDC  1.25  to 9yP...  settled',
    '',
  ].join('\n'));
  assert.equal(renderHistoryHuman({ rows: [rows[0], rows[2]] }), [
    '2026-12-11T11:58:00.000Z  solana  USDC  1.25  to 9yP...  signed',
    '2026-12-11T11:58:04.000Z  solana  USDC  1.25  to 9yP...  settled',
    '',
  ].join('\n'));
});

test('status prints the hash, cluster, network label and outcome', () => {
  assert.equal(renderStatusHuman({
    hash: '5abc', cluster: 'testnet', network: 'solana', outcome: 'settled',
  }), [
    'hash:    5abc',
    'cluster: testnet',
    'network: solana (devnet)',
    'outcome: settled',
    '',
  ].join('\n'));
  assert.equal(renderStatusHuman({
    hash: '0xabc', cluster: 'mainnet', network: 'base', outcome: 'settled',
  }), [
    'hash:    0xabc',
    'cluster: mainnet',
    'network: base (mainnet)',
    'outcome: settled',
    '',
  ].join('\n'));
  assert.deepEqual(renderStatusJson({
    hash: '0xabc', cluster: 'testnet', network: 'base', outcome: 'unknown',
  }), {
    hash: '0xabc', cluster: 'testnet', network: 'base', outcome: 'unknown',
  });
});

test('pending prints a stable table and the exact JSON request shape', () => {
  const requests = [{
    id: REQUEST, cluster: 'testnet', network: 'solana', asset: 'USDC', amount: '1.25', to: TO,
    expiresAt: EXPIRES, approved: true,
  }];

  assert.equal(renderPendingHuman({ requests }), [
    'id        cluster  network  asset  amount  to        expires   approved',
    '01J8Z...  testnet  solana   USDC   1.25    9yP...    12:15     yes',
    '',
  ].join('\n'));
  assert.deepEqual(renderPendingJson({ requests }), {
    requests: [{
      id: REQUEST, cluster: 'testnet', network: 'solana', asset: 'USDC', amount: '1.25', to: TO,
      expiresAt: EXPIRES, approved: true,
    }],
  });
});

test('send in confirm mode prints the full request block and exits via requestId', () => {
  const result = /** @type {import('../../src/cli/render/send.mjs').SendView} */ ({
    mode: 'confirm',
    cluster: 'testnet',
    requestId: REQUEST,
    hash: null,
    outcome: null,
    network: 'solana',
    asset: 'USDC',
    to: TO,
    amount: '1.25',
    fee: '0.000005',
    feeAsset: 'SOL',
    expiresAt: EXPIRES,
    code: 'K7M2QX',
  });

  assert.equal(renderSendHuman(result), [
    'approval required',
    'cluster: testnet',
    `request: ${REQUEST}`,
    'network: solana (devnet)',
    'asset:   USDC',
    `to:      ${TO}`,
    'amount:  1.25',
    'fee est: 0.000005 SOL (not counted against the limit)',
    `expires: ${EXPIRES} (15 minutes)`,
    'nothing was signed.',
    '',
    'code:    K7M2QX',
    'ask the human to reply with that code, then run:',
    `  agent-pocket-money approve ${REQUEST} --code K7M2QX`,
    '',
  ].join('\n'));
  assert.deepEqual(renderSendJson(result), {
    mode: 'confirm',
    cluster: 'testnet',
    requestId: REQUEST,
    hash: null,
    outcome: null,
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    fee: '0.000005',
    feeAsset: 'SOL',
    expiresAt: EXPIRES,
    code: 'K7M2QX',
  });
});

test('send in auto mode prints the sent block and its result object', () => {
  const result = /** @type {import('../../src/cli/render/send.mjs').SendView} */ ({
    mode: 'auto',
    cluster: 'testnet',
    requestId: null,
    hash: '5abc',
    outcome: 'settled',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    fee: '0.000005',
    feeAsset: 'SOL',
  });

  assert.equal(renderSendHuman(result), [
    'sent',
    'cluster: testnet',
    'hash:    5abc',
    'network: solana (devnet)',
    'asset:   USDC',
    'amount:  1.25',
    'fee:     0.000005 SOL',
    'outcome: settled',
    '',
  ].join('\n'));
  assert.deepEqual(renderSendJson(result), {
    mode: 'auto',
    cluster: 'testnet',
    requestId: null,
    hash: '5abc',
    outcome: 'settled',
    network: 'solana',
    asset: 'USDC',
    amount: '1.25',
    fee: '0.000005',
    feeAsset: 'SOL',
  });
});

test('a send result object carries an error when the action failed after signing', () => {
  const error = new Reverted('reverted', 'error: transaction 5abc reverted', { hash: '5abc' });
  const result = resultObject({
    mode: 'auto', requestId: null, hash: '5abc', outcome: 'failed',
    network: 'solana', asset: 'USDC', amount: '1.25', fee: '0.000005', feeAsset: 'SOL',
  }, error);

  const failure = /** @type {{ code: number, reason: string }} */ (result.error);
  assert.equal(failure.code, 9);
  assert.equal(failure.reason, 'reverted');
});

test('cancel prints the request terms and the exact JSON shape', () => {
  const result = {
    id: REQUEST, cancelled: true, cluster: 'testnet', network: 'solana', asset: 'USDC', amount: '1.25',
  };

  assert.equal(renderCancelHuman(result), [
    `request: ${REQUEST}`,
    'cluster: testnet',
    'network: solana (devnet)',
    'asset:   USDC',
    'amount:  1.25',
    'cancelled; nothing was signed',
    '',
  ].join('\n'));
  assert.deepEqual(renderCancelJson(result), result);
});

test('approve renders the pre-prompt block and the post-approval next step', () => {
  const view = {
    id: REQUEST,
    cluster: 'testnet',
    network: 'solana',
    asset: 'USDC',
    to: TO,
    amount: '1.25',
    remainingToday: '3.75',
    expiresAt: EXPIRES,
    notes: ["note: 1 unresolved send holds 0.5 of today's limit; run status sig-a"],
  };

  assert.equal(renderApprovePrompt(view), [
    `request: ${REQUEST}`,
    'cluster: testnet',
    'network: solana (devnet)',
    'asset:   USDC',
    `to:      ${TO}`,
    'amount:  1.25',
    'remaining today: 3.75 USDC',
    "note: 1 unresolved send holds 0.5 of today's limit; run status sig-a",
    '(the note is informational; approve resolves nothing)',
    `expires: ${EXPIRES}`,
    '',
    '',
  ].join('\n'));
  assert.equal(renderApproveDone({ id: REQUEST }), [
    `approved ${REQUEST}`,
    `next: agent-pocket-money send --request ${REQUEST}`,
    '',
  ].join('\n'));
});

test('errorEnvelope has code, reason, message, detail and no secret fields', () => {
  const error = new PolicyDenied(
    'per-send-limit',
    'denied: amount exceeds solana.USDC.maxPerSend in /tmp/policy.json',
    { path: '/tmp/policy.json', key: 'solana.USDC.maxPerSend' },
  );

  assert.deepEqual(errorEnvelope(error), {
    error: {
      code: 3,
      reason: 'per-send-limit',
      message: 'denied: amount exceeds solana.USDC.maxPerSend in /tmp/policy.json',
      detail: { path: '/tmp/policy.json', key: 'solana.USDC.maxPerSend' },
    },
  });
  assert.equal(JSON.stringify(errorEnvelope(error)).includes('raw-bytes'), false);
  assert.equal(JSON.stringify(errorEnvelope(error)).includes(SOLANA_KEY), false);
});

test('human errors keep the §12 prefix and unclassified failures say "error:"', () => {
  const cases = [
    [new PolicyDenied('per-send-limit', 'denied: over maxPerSend'), 'denied:'],
    [new InsufficientFunds('insufficient-funds', 'insufficient: need 0.5 SOL'), 'insufficient:'],
    [new UnknownOutcome('unknown-outcome', 'unknown: hash 5abc'), 'unknown:'],
    [new ApprovalRequired('approval-required', 'approval-required: 01J8Z'), 'approval-required:'],
    [new ApprovalUnusable('approval-unusable', 'approval-unusable: 01J8Z'), 'approval-unusable:'],
    [new InternalError('internal', 'error: ledger row is invalid'), 'error:'],
  ];

  for (const [error, prefix] of cases) {
    assert.equal(errorMessage(/** @type {Error} */ (error)), /** @type {Error} */ (error).message);
    assert.equal(/** @type {Error} */ (error).message.startsWith(String(prefix)), true);
  }

  const crash = errorMessage(new Error('boom'));
  assert.match(crash, /^error: boom \(bug in agent-pocket-money; rerun with --debug/);
  assert.deepEqual(errorEnvelope(new Error('boom')), {
    error: { code: 1, reason: 'internal', message: crash, detail: {} },
  });
});

test('dispatch wires balance and policy through the fake adapters', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const balanceIo = captureIo();

  const balanceCode = await dispatch(['balance'], {
    home, adapters: fakeAdapters(), now: NOW, ...balanceIo.sinks,
  });
  assert.equal(balanceCode, 0);
  assert.equal(balanceIo.out(), renderBalanceHuman(
    await showBalance({ cluster: 'testnet', home, adapters: fakeAdapters(), now: NOW }),
  ));
  assert.equal(balanceIo.err(), '');

  const policyIo = captureIo();
  const policyCode = await dispatch(['policy'], {
    home, adapters: fakeAdapters(), now: NOW, ...policyIo.sinks,
  });
  assert.equal(policyCode, 0);
  assert.match(policyIo.out(), /^policy: /);
  assert.equal(policyIo.err(), '');
});

test('dispatch honours balance --network and refuses stray positionals', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);

  const filtered = captureIo();
  const code = await dispatch(['balance', '--network', 'base'], {
    home, adapters: fakeAdapters(), now: NOW, ...filtered.sinks,
  });
  assert.equal(code, 0);
  assert.match(filtered.out(), /^cluster: testnet\nbase \(sepolia\)/);
  assert.equal(filtered.out().includes('solana (devnet)'), false);

  const stray = captureIo();
  const strayCode = await dispatch(['create', 'unexpected'], {
    home, adapters: fakeAdapters(), now: NOW, ...stray.sinks,
  });
  assert.equal(strayCode, 2);
  assert.match(stray.err(), /^usage: create takes no positional arguments/);
});

test('dispatch emits a JSON envelope on a --json failure and keeps stderr human', async () => {
  const home = tempHome();
  const io = captureIo();

  const code = await dispatch(['balance', '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 2);
  const envelope = JSON.parse(io.out());
  assert.equal(envelope.error.code, 2);
  assert.equal(envelope.error.reason, 'usage');
  assert.equal(envelope.error.detail.path, policyPath(home));
  assert.match(io.err(), /^usage: /);
});

test('--debug prints a stack trace to stderr only and never changes the exit code', async () => {
  const home = tempHome();
  const io = captureIo();

  const code = await dispatch(['--debug', 'balance'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /^usage: /);
  assert.match(io.err(), /\n\s+at /);
});

test('--json errors survive a parse-stage failure only where the command allows it', async () => {
  const home = tempHome();

  const bogus = captureIo();
  const bogusCode = await dispatch(['balance', '--json', '--bogus'], {
    home, adapters: fakeAdapters(), ...bogus.sinks,
  });
  assert.equal(bogusCode, 2);
  assert.equal(bogus.out().trim().split('\n').length, 1);
  assert.equal(JSON.parse(bogus.out()).error.code, 2);
  assert.match(bogus.err(), /^usage: unknown flag --bogus/);

  const missing = captureIo();
  const missingCode = await dispatch(['balance', '--json', '--network'], {
    home, adapters: fakeAdapters(), ...missing.sinks,
  });
  assert.equal(missingCode, 2);
  assert.equal(JSON.parse(missing.out()).error.code, 2);
  assert.match(missing.err(), /^usage: flag --network needs a value/);

  const refused = captureIo();
  const refusedCode = await dispatch(['create', '--json', '--bogus'], {
    home, adapters: fakeAdapters(), ...refused.sinks,
  });
  assert.equal(refusedCode, 2);
  assert.equal(refused.out(), '');
  assert.match(refused.err(), /^usage: /);
});

test('--debug prints a stack for a parse-stage failure too', async () => {
  const io = captureIo();

  const code = await dispatch(['--debug', 'frobnicate'], {
    home: tempHome(), adapters: fakeAdapters(), ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /^usage: unknown command: frobnicate/);
  assert.match(io.err(), /\n\s+at /);
});

test('dispatch runs history on an empty ledger and refuses unknown commands with exit 2', async () => {
  const home = tempHome();
  const empty = captureIo();
  const historyCode = await dispatch(['history'], { home, adapters: fakeAdapters(), ...empty.sinks });
  assert.equal(historyCode, 0);
  assert.equal(empty.out(), '');
  assert.equal(empty.err(), '');

  const unknown = captureIo();
  const unknownCode = await dispatch(['frobnicate'], {
    home, adapters: fakeAdapters(), ...unknown.sinks,
  });
  assert.equal(unknownCode, 2);
  assert.equal(unknown.out(), '');
  assert.match(unknown.err(), /unknown command/);

  const jsonMisuse = captureIo();
  const misuseCode = await dispatch(['create', '--json'], {
    home, adapters: fakeAdapters(), ...jsonMisuse.sinks,
  });
  assert.equal(misuseCode, 2);
  assert.equal(jsonMisuse.out(), '');
});

/** @returns {{ sinks: { stdout: (text: string) => void, stderr: (text: string) => void }, out: () => string, err: () => string }} */
function captureIo() {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  return {
    sinks: { stdout: (text) => out.push(text), stderr: (text) => err.push(text) },
    out: () => out.join(''),
    err: () => err.join(''),
  };
}

/**
 * Run the real binary against a temp home.
 * @param {string[]} args
 * @param {string} home
 */
function runBinary(args, home) {
  return spawnSync(process.execPath, ['bin/agent-pocket-money.mjs', ...args], {
    cwd: ROOT,
    env: { ...process.env, AGENT_POCKET_MONEY_HOME: home },
    encoding: 'utf8',
  });
}

test('the real binary prints --version and --help and exits 0', () => {
  const home = tempHome();
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));

  const version = runBinary(['--version'], home);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), pkg.version);
  assert.equal(version.stderr, '');

  const help = runBinary(['--help'], home);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^usage: agent-pocket-money <command>/);
  assert.match(help.stdout, /balance \[--network\] \[--json\]/);
});

test('the real binary create writes a closed wallet and prints the §8.1 block', () => {
  const home = tempHome();

  const created = runBinary(['create'], home);

  assert.equal(created.status, 0);
  assert.equal(created.stderr, '');
  const lines = created.stdout.trimEnd().split('\n');
  assert.equal(lines[0], 'cluster: testnet');
  assert.match(lines[1] ?? '', /^solana \(devnet\):  \S+$/);
  assert.match(lines[2] ?? '', /^base   \(sepolia\): 0x[0-9a-f]{40}$/);
  assert.equal(lines[3], `policy: ${policyPath(home)}`);
  assert.equal(lines[4], 'mode:   confirm (closed until the limits are set)');
  assert.equal(lines[8], 'to set a limit:');
  assert.equal(lines[9], `  chmod 0644 ${policyPath(home)}`);
  assert.equal(lines[10], '  write the JSON');
  assert.equal(lines[11], `  chmod 0444 ${policyPath(home)}`);

  assert.equal(statSync(clusterKeyPath(home, 'testnet', 'solana')).mode & 0o777, 0o600);
  assert.equal(statSync(clusterKeyPath(home, 'testnet', 'base')).mode & 0o777, 0o600);
  assert.equal(statSync(policyPath(home)).mode & 0o777, 0o444);
});

test('the real binary policy and receive read the created wallet without the network', () => {
  const home = tempHome();
  const created = runBinary(['create'], home);
  assert.equal(created.status, 0);
  const solanaAddress = created.stdout.match(/^solana \(devnet\):  (\S+)$/m)?.[1];
  const baseAddress = created.stdout.match(/^base   \(sepolia\): (0x[0-9a-f]{40})$/m)?.[1];
  assert.ok(solanaAddress);
  assert.ok(baseAddress);

  const policy = runBinary(['policy'], home);
  assert.equal(policy.status, 0);
  assert.match(policy.stdout, new RegExp(`^policy: ${escapeRegExp(policyPath(home))}$`, 'm'));
  assert.match(policy.stdout, /^mode:   confirm$/m);
  assert.match(policy.stdout, /left 0\.00 \(closed\)/);
  assert.match(policy.stdout, /to write a limit:/);
  assert.match(policy.stdout, new RegExp(`  chmod 0644 ${escapeRegExp(policyPath(home))}`));

  const solana = runBinary(['receive', '--network', 'solana'], home);
  assert.equal(solana.status, 0);
  assert.equal(solana.stdout, `solana (devnet): ${solanaAddress}\n`);

  const base = runBinary(['receive', '--network', 'base'], home);
  assert.equal(base.status, 0);
  assert.equal(base.stdout, `base (sepolia): ${baseAddress}\n`);
});

test('the real binary balance fails cleanly without a wallet and never touches the network', () => {
  const home = tempHome();

  const balance = runBinary(['balance'], home);
  assert.equal(balance.status, 2);
  assert.equal(balance.stdout, '');
  assert.match(balance.stderr, /^usage: cannot read policy file/);

  const json = runBinary(['balance', '--json'], home);
  assert.equal(json.status, 2);
  const envelope = JSON.parse(json.stdout);
  assert.equal(envelope.error.code, 2);
  assert.equal(envelope.error.reason, 'usage');
  assert.match(json.stderr, /^usage: /);

  assert.equal(existsSync(join(home, 'ledger.jsonl')), false);
});

test('the real binary reads an empty history and refuses unknown and misplaced invocations', () => {
  const home = tempHome();

  const unknown = runBinary(['frobnicate'], home);
  assert.equal(unknown.status, 2);
  assert.equal(unknown.stdout, '');
  assert.match(unknown.stderr, /^usage: unknown command: frobnicate/);

  const history = runBinary(['history'], home);
  assert.equal(history.status, 0);
  assert.equal(history.stdout, '');
  assert.equal(history.stderr, '');

  const versionAfter = runBinary(['send', '--version'], home);
  assert.equal(versionAfter.status, 2);
  assert.equal(versionAfter.stdout, '');
  assert.match(versionAfter.stderr, /unknown flag --version/);

  const noNetwork = runBinary(['receive'], home);
  assert.equal(noNetwork.status, 2);
  assert.equal(noNetwork.stdout, '');
  assert.match(noNetwork.stderr, /^usage: receive requires --network/);
});

/** @param {string} text @returns {string} */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

test('history prints a revoked resolution and dashes when no signed row matches', () => {
  const rows = [
    signedFor({ id: ID_A, ts: '2026-12-11T11:58:00.000Z' }),
    revokedRow({
      id: ID_B, ts: '2026-12-11T11:58:06.000Z', ref: ID_A, reason: 'manual',
    }),
  ];

  assert.equal(renderHistoryHuman({ rows }), [
    '2026-12-11T11:58:00.000Z  solana  USDC  1.25  to 9yP...  signed',
    '2026-12-11T11:58:06.000Z  solana  USDC  1.25  to 9yP...  revoked',
    '',
  ].join('\n'));
  assert.equal(
    renderHistoryHuman({ rows: [rows[1]] }),
    '2026-12-11T11:58:06.000Z  -  -  -  -  revoked\n',
  );
});
