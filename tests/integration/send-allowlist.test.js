import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { fold, spentToday } from '../../src/ledger/fold.mjs';
import { approvePending, listPending } from '../../src/ledger/pending.mjs';
import { expiredRow, failedRow, settledRow, signedRow } from '../../src/ledger/schema.mjs';
import { send } from '../../src/ops/send.mjs';
import { parseAmount } from '../../src/shared/amount.mjs';
import { ApprovalRequired, ApprovalUnusable, PolicyDenied } from '../../src/shared/errors.mjs';
import { newUlid } from '../../src/shared/id.mjs';
import {
  clusterKeyPath,
  ledgerPath,
  pendingDir,
  pendingPath,
  policyPath,
} from '../../src/shared/paths.mjs';
import { setSleep } from '../../src/shared/sleep.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { captureIo, fakeAdapters } from '../helpers/adversarial.mjs';

setSleep(async () => {});

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const LATER = new Date(`${DAY}T12:00:01.000Z`);
const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
const BASE_TO = '0xabcdef0123456789abcdef0123456789abcdef01';
const BASE_TO_MIXED = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
const NEW_BASE_TO = `0x${'33'.repeat(20)}`;

/** @type {Record<string, any>} */
const ALLOWLIST_POLICY = {
  cluster: 'testnet',
  mode: 'allowlist',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
  base: {
    ETH: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
};

/** The same limits, tight enough that the per-day budget bites after two sends. */
const TIGHT_POLICY = {
  ...ALLOWLIST_POLICY,
  base: { ETH: { maxPerSend: '0.5', maxPerDay: '1' }, USDC: { maxPerSend: '2', maxPerDay: '3' } },
};

/** One send, the argument set every case varies only in `home` and policy. */
const SEND_ARGS = [
  'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1.25',
];

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-allow-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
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

/**
 * One ledger history for `to`: a signed row plus the resolution the state asks
 * for. `signed` leaves the row open, which is not a settled payment.
 *
 * @param {string} home
 * @param {string} to
 * @param {'settled' | 'failed' | 'expired' | 'signed'} [state]
 * @param {Partial<import('../../src/ledger/schema.mjs').SignedFields>} [overrides]
 * @returns {import('../../src/ledger/schema.mjs').SignedRow}
 */
function payee(home, to, state = 'settled', overrides = {}) {
  const row = signedRow({
    id: newUlid(new Date(`${DAY}T11:00:00.000Z`)),
    ts: `${DAY}T11:00:00.000Z`,
    cluster: 'testnet',
    network: 'base',
    asset: 'USDC',
    amount: '1',
    to,
    fee: '0.0001',
    feeAsset: 'ETH',
    hash: `sig-${to}-${state}`,
    raw: 'bytes',
    ...overrides,
  });
  appendRow(home, row);
  const refId = newUlid(new Date(`${DAY}T11:00:01.000Z`));
  const ts = `${DAY}T11:00:01.000Z`;
  if (state === 'settled') appendRow(home, settledRow({ id: refId, ts, ref: row.id, hash: row.hash }));
  if (state === 'failed') appendRow(home, failedRow({ id: refId, ts, ref: row.id, error: 'reverted' }));
  if (state === 'expired') appendRow(home, expiredRow({ id: refId, ts, ref: row.id, reason: 'expired' }));
  return row;
}

/** @param {string} home @returns {import('../../src/ledger/pending.mjs').PendingRequest} */
function onlyPending(home) {
  const rows = listPending(home);
  assert.equal(rows.length, 1);
  return /** @type {import('../../src/ledger/pending.mjs').PendingRequest} */ (rows[0]);
}

/** @param {string} home @returns {import('../../src/ledger/schema.mjs').SignedRow[]} */
function signedRows(home) {
  return /** @type {import('../../src/ledger/schema.mjs').SignedRow[]} */ (
    readRows(home).filter((row) => row.type === 'signed')
  );
}

test('an allowlist policy loads and routes a new payee through the code flow', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const adapters = fakeAdapters();

  await assert.rejects(
    send({
      cluster: 'testnet',
      home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof ApprovalRequired);
      assert.equal(exitCodeFor(error), 11);
      return true;
    },
  );

  const pending = onlyPending(home);
  assert.equal(pending.policyMode, 'allowlist');
  assert.equal(pending.to, BASE_TO);
  assert.equal(signedRows(home).length, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
});

test('a settled row to the checksummed form of the address makes it known', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  payee(home, BASE_TO);
  const adapters = fakeAdapters();

  const result = await send({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO_MIXED, amount: '1.25', adapters, now: NOW,
  });

  assert.equal(result.mode, 'allowlist');
  assert.equal(result.outcome, 'settled');
  assert.equal(listPending(home).length, 0);
});

/** @type {Array<'failed' | 'expired'>} */
const NOT_PAID = ['failed', 'expired'];

test('a failed or expired row does not make a payee known', async () => {
  for (const state of NOT_PAID) {
    const home = tempHome();
    seedKeys(home);
    writePolicy(home, ALLOWLIST_POLICY);
    payee(home, BASE_TO, state);
    const adapters = fakeAdapters();

    await assert.rejects(
      send({
        cluster: 'testnet',
        home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW,
      }),
      (error) => {
        assert.ok(error instanceof ApprovalRequired, state);
        return true;
      },
      state,
    );
    assert.equal(onlyPending(home).policyMode, 'allowlist', state);
    assert.equal(adapters.base.calls.buildAndSign, 0, state);
  }
});

test('a still-open signed row makes the payee known and sends without a code', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  payee(home, BASE_TO, 'signed');
  const adapters = fakeAdapters();

  const result = await send({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW,
  });

  assert.equal(result.mode, 'allowlist');
  assert.equal(result.outcome, 'settled');
  assert.equal(listPending(home).length, 0);
  assert.equal(signedRows(home).length, 2);
});

test('a settled row on the other cluster does not make a payee known', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  payee(home, BASE_TO, 'settled', { cluster: 'mainnet' });
  const adapters = fakeAdapters();

  await assert.rejects(
    send({
      cluster: 'testnet',
      home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof ApprovalRequired);
      return true;
    },
  );
  assert.equal(signedRows(home).length, 1);
});

test('a known payee does not lift the per-send cap', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, {
    ...ALLOWLIST_POLICY,
    base: {
      ETH: { maxPerSend: '0.5', maxPerDay: '1' },
      USDC: { maxPerSend: '1', maxPerDay: '100' },
    },
  });
  payee(home, BASE_TO);
  const adapters = fakeAdapters();

  await assert.rejects(
    send({
      cluster: 'testnet',
      home, network: 'base', asset: 'USDC', to: BASE_TO, amount: '1.25', adapters, now: NOW,
    }),
    (error) => {
      assert.ok(error instanceof PolicyDenied);
      assert.equal(error.reason, 'per-send-limit');
      assert.equal(exitCodeFor(error), 3);
      return true;
    },
  );
  assert.equal(signedRows(home).length, 1);
  assert.equal(listPending(home).length, 0);
  assert.equal(adapters.base.calls.buildAndSign, 0);
});

test('a settled request-route payment and a settled direct payment share one day budget', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, TIGHT_POLICY);
  const adapters = fakeAdapters();

  // 1. an unknown payee: the code flow, then the human approves and it settles.
  const first = await sendForApprovalRequired(home, adapters, NEW_BASE_TO, NOW);
  approvePending(home, first, NOW);
  await send({ cluster: 'testnet', home, request: first, adapters, now: NOW });
  assert.equal(
    spentToday(fold(readRows(home), NOW, 'testnet').byAsset, 'base', 'USDC'),
    parseAmount('1.25', 6),
  );

  // 2. now known: the same money leaves without a code and lands on the same day.
  const direct = await send({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to: NEW_BASE_TO, amount: '1.25', adapters, now: LATER,
  });
  assert.equal(direct.mode, 'allowlist');
  assert.equal(
    spentToday(fold(readRows(home), LATER, 'testnet').byAsset, 'base', 'USDC'),
    parseAmount('2.5', 6),
  );

  // 3. 2.5 of 3 spent: one more 1.25 is over the cap for either route.
  for (const to of [NEW_BASE_TO, BASE_TO]) {
    await assert.rejects(
      send({
        cluster: 'testnet',
        home, network: 'base', asset: 'USDC', to, amount: '1.25', adapters, now: LATER,
      }),
      (error) => {
        assert.ok(error instanceof PolicyDenied, to);
        assert.equal(error.reason, 'daily-limit', to);
        assert.equal(exitCodeFor(error), 4, to);
        return true;
      },
      to,
    );
  }
  assert.equal(
    spentToday(fold(readRows(home), LATER, 'testnet').byAsset, 'base', 'USDC'),
    parseAmount('2.5', 6),
  );
});

test('an approved allowlist request executes through send --request', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const adapters = fakeAdapters();
  const id = await sendForApprovalRequired(home, adapters, BASE_TO, NOW);

  approvePending(home, id, NOW);
  const result = await send({ cluster: 'testnet', home, request: id, adapters, now: LATER });

  assert.equal(result.outcome, 'settled');
  assert.equal(result.requestId, id);
  assert.equal(listPending(home).length, 0);
  const row = signedRows(home)[0];
  assert.equal(row.to, BASE_TO);
  assert.equal(row.approvalId, id);
});

test('a mode change between the request and its execution makes it unusable', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const adapters = fakeAdapters();
  const id = await sendForApprovalRequired(home, adapters, BASE_TO, NOW);
  approvePending(home, id, NOW);

  // the human switches the wallet to auto after reading the request.
  chmodSync(policyPath(home), 0o644);
  writePolicy(home, { ...ALLOWLIST_POLICY, mode: 'auto' });
  await assert.rejects(
    send({ cluster: 'testnet', home, request: id, adapters, now: LATER }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(exitCodeFor(error), 12);
      return true;
    },
  );
  assert.equal(signedRows(home).length, 0);
});

test('policy counts the ledger payees and says a new one asks for a code', async () => {
  const home = tempHome();
  seedKeys(home);
  payee(home, BASE_TO);
  payee(home, SOL_TO, 'settled', { network: 'solana', fee: '0.000005', feeAsset: 'SOL' });
  payee(home, NEW_BASE_TO, 'failed');
  payee(home, `0x${'44'.repeat(20)}`, 'settled', { cluster: 'mainnet' });

  const { human, json } = await policyOutput(home, 'allowlist');

  assert.equal(
    human.includes(
      '\npayees:  2 known from the ledger; a new payee asks for a code\n',
    ),
    true,
    human,
  );
  assert.equal(json.mode, 'allowlist');
  assert.equal(json.payees, 2);
});

test('policy prints no payees line for confirm and auto', async () => {
  for (const mode of ['confirm', 'auto']) {
    const home = tempHome();
    seedKeys(home);
    payee(home, BASE_TO);
    const { human, json } = await policyOutput(home, mode);

    assert.equal(human.includes('payees:'), false, mode);
    assert.equal(json.mode, mode, mode);
    assert.equal('payees' in json, false, mode);
  }
});

test('dispatch send --json under allowlist keeps the request shape', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const io = captureIo();

  const code = await dispatch([...SEND_ARGS, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 11);
  assert.equal(io.err(), '');
  const result = JSON.parse(io.out());
  assert.deepEqual(Object.keys(result).sort(), [
    'amount', 'asset', 'cluster', 'code', 'expiresAt', 'fee', 'feeAsset', 'hash', 'mode', 'network',
    'outcome', 'requestId',
  ]);
  assert.equal(result.mode, 'allowlist');
  assert.equal(result.hash, null);
  assert.equal(result.outcome, null);
  assert.equal(result.requestId, onlyPending(home).id);
});

test('dispatch send --json for a known payee reports the allowlist mode', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  payee(home, BASE_TO);
  const io = captureIo();

  const code = await dispatch([...SEND_ARGS, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0, io.err());
  assert.equal(io.err(), '');
  const result = JSON.parse(io.out());
  assert.equal(result.mode, 'allowlist');
  assert.notEqual(result.hash, null);
  assert.equal(result.outcome, 'settled');
  assert.equal(result.requestId, null);
});

/** The request id of a send that crashed after appending its row (§2, replay label). */
const CONSUMED_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

test('an allowlist replay of a consumed request reports the allowlist mode', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  payee(home, BASE_TO, 'settled', { approvalId: CONSUMED_ID });
  const io = captureIo();

  const code = await dispatch(['send', '--request', CONSUMED_ID, '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0, io.err());
  const result = JSON.parse(io.out());
  assert.equal(result.mode, 'allowlist', 'the replay names the policy, not the route');
  assert.equal(result.requestId, CONSUMED_ID);
  assert.equal(result.outcome, 'settled');
  assert.equal(listPending(home).length, 0);
  assert.equal(signedRows(home).length, 1, 'a replay signs no second row');
});

test('dispatch under allowlist asks for a code, then signs without one', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const unknownIo = captureIo();

  const unknownCode = await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: NOW, ...unknownIo.sinks,
  });
  assert.equal(unknownCode, 11);
  assert.equal(unknownIo.err(), '');
  const pending = onlyPending(home);
  assert.equal(unknownIo.out().startsWith('approval required\n'), true, unknownIo.out());
  assert.equal(unknownIo.out().includes(`request: ${pending.id}`), true);
  assert.equal(unknownIo.out().includes(`code:    ${pending.code}\n`), true);
  assert.equal(signedRows(home).length, 0);

  approvePending(home, pending.id, NOW);
  await send({
    cluster: 'testnet', home, request: pending.id, adapters: fakeAdapters(), now: NOW,
  });

  const knownIo = captureIo();
  const knownCode = await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: LATER, ...knownIo.sinks,
  });
  assert.equal(knownCode, 0);
  assert.equal(knownIo.err(), '');
  const fresh = signedRows(home)[1];
  assert.equal(knownIo.out(), [
    'sent',
    'cluster: testnet',
    `hash:    ${fresh.hash}`,
    'network: base (sepolia)',
    'asset:   USDC',
    'amount:  1.25',
    'fee:     0.0001 ETH',
    'outcome: settled',
    '',
  ].join('\n'));
  assert.equal(listPending(home).length, 0);
});

test('the one-time code is consumed through the CLI: send, approve --code, send --request', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const askIo = captureIo();

  const askCode = await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: NOW, ...askIo.sinks,
  });
  assert.equal(askCode, 11);
  const pending = onlyPending(home);

  const wrongIo = captureIo();
  const wrongCode = await dispatch(['approve', pending.id, '--code', 'ZZZZZZ'], {
    home, now: NOW, ...wrongIo.sinks,
  });
  assert.equal(wrongCode, 2);
  assert.match(wrongIo.err(), /code does not match/);
  assert.equal(
    JSON.parse(readFileSync(pendingPath(home, pending.id), 'utf8')).approvedAt,
    undefined,
    'a wrong code must not consume the request',
  );
  assert.equal(signedRows(home).length, 0);

  const approveIo = captureIo();
  const approveCode = await dispatch(['approve', pending.id, '--code', pending.code], {
    home, now: NOW, ...approveIo.sinks,
  });
  assert.equal(approveCode, 0);
  assert.match(approveIo.out(), new RegExp(`approved ${pending.id}`));

  const executeIo = captureIo();
  const executeCode = await dispatch(['send', '--request', pending.id], {
    home, adapters: fakeAdapters(), now: NOW, ...executeIo.sinks,
  });
  assert.equal(executeCode, 0);
  assert.equal(executeIo.err(), '');
  assert.equal(executeIo.out().startsWith('sent\n'), true, executeIo.out());
  assert.equal(listPending(home).length, 0);
  assert.equal(signedRows(home).length, 1);

  const knownIo = captureIo();
  const knownCode = await dispatch(SEND_ARGS, {
    home, adapters: fakeAdapters(), now: LATER, ...knownIo.sinks,
  });
  assert.equal(knownCode, 0);
  assert.equal(knownIo.out().startsWith('sent\n'), true, knownIo.out());
  assert.equal(signedRows(home).length, 2);
});

test('a pending file whose policyMode is not one of the three values is unusable', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const id = await sendForApprovalRequired(home, fakeAdapters(), NEW_BASE_TO, NOW);
  approvePending(home, id, NOW);
  const path = pendingPath(home, id);
  const file = JSON.parse(readFileSync(path, 'utf8'));
  file.policyMode = 'superuser';
  writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
  chmodSync(path, 0o600);

  const error = await send({
    cluster: 'testnet', home, request: id, adapters: fakeAdapters(), now: LATER,
  }).catch((caught) => caught);

  assert.ok(error instanceof ApprovalUnusable);
  assert.equal(/** @type {any} */ (error).detail.cause, 'mode');
  assert.equal(exitCodeFor(error), 12);
  assert.equal(signedRows(home).length, 0);
});

test('a --dry-run quote for an unknown payee writes nothing and trusts nobody', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const io = captureIo();

  const code = await dispatch([...SEND_ARGS, '--dry-run'], {
    home, adapters: fakeAdapters(), now: NOW, ...io.sinks,
  });

  assert.equal(code, 0, io.err());
  assert.match(io.out(), /approval: would ask for approval \(new payee\)/);
  assert.equal(existsSync(ledgerPath(home)), false);
  assert.equal(existsSync(pendingDir(home)), false);
  await sendForApprovalRequired(home, fakeAdapters(), BASE_TO, NOW);
});

test('a refused or cancelled request writes no ledger row, so the payee stays unknown', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  const first = await sendForApprovalRequired(home, fakeAdapters(), NEW_BASE_TO, NOW);

  const refusedIo = captureIo();
  const refusedCode = await dispatch(['approve', first, '--code', 'ZZZZZZ'], {
    home, now: NOW, ...refusedIo.sinks,
  });
  assert.equal(refusedCode, 2);
  assert.equal(signedRows(home).length, 0);

  const cancelIo = captureIo();
  const cancelCode = await dispatch(['cancel', first], { home, now: LATER, ...cancelIo.sinks });
  assert.equal(cancelCode, 0, cancelIo.err());
  assert.match(cancelIo.out(), /cancelled; nothing was signed/);
  assert.equal(readRows(home).length, 0);
  assert.equal(listPending(home).length, 0);

  const second = await sendForApprovalRequired(home, fakeAdapters(), NEW_BASE_TO, LATER);
  assert.notEqual(second, first, 'the refused payee must be new again');
});

/**
 * One send to a payee the ledger does not know yet; returns its request id.
 *
 * @param {string} home
 * @param {ReturnType<typeof fakeAdapters>} adapters
 * @param {string} to
 * @param {Date} now
 * @returns {Promise<string>}
 */
async function sendForApprovalRequired(home, adapters, to, now) {
  const error = await send({
    cluster: 'testnet',
    home, network: 'base', asset: 'USDC', to, amount: '1.25', adapters, now,
  }).catch((caught) => caught);
  assert.ok(error instanceof ApprovalRequired);
  return /** @type {string} */ (error.detail.id);
}

/**
 * `policy` on a written mode, in both presentations.
 *
 * @param {string} home
 * @param {string} mode
 * @returns {Promise<{ human: string, json: Record<string, any> }>}
 */
async function policyOutput(home, mode) {
  writePolicy(home, { ...ALLOWLIST_POLICY, mode });
  const humanIo = captureIo();
  const jsonIo = captureIo();
  const humanCode = await dispatch(['policy'], {
    home, adapters: fakeAdapters(), now: NOW, ...humanIo.sinks,
  });
  const jsonCode = await dispatch(['policy', '--json'], {
    home, adapters: fakeAdapters(), now: NOW, ...jsonIo.sinks,
  });
  assert.equal(humanCode, 0);
  assert.equal(jsonCode, 0);
  return { human: humanIo.out(), json: JSON.parse(jsonIo.out()) };
}
