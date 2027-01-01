import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { makePrompt } from '../../src/cli/prompt.mjs';
import { renderApprovePrompt } from '../../src/cli/render/approve.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import { approvePending, createPending, readPending } from '../../src/ledger/pending.mjs';
import { signedRow } from '../../src/ledger/schema.mjs';
import { approveRequest } from '../../src/ops/approve.mjs';
import { cancelRequest } from '../../src/ops/cancel.mjs';
import { listPending } from '../../src/ops/pending.mjs';
import { ApprovalUnusable, UsageError } from '../../src/shared/errors.mjs';
import { lockPath, pendingPath, policyPath } from '../../src/shared/paths.mjs';

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const TTL_MS = 15 * 60 * 1000;
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const ID_C = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const ID_D = '01ARZ3NDEKTSV4RRFFQ69G5FAY';
const ID_E = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';
const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
const BASE_TO = '0xabcdef0123456789abcdef0123456789abcdef01';

const POLICY = {
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '1', maxPerDay: '2' },
    USDC: { maxPerSend: '2', maxPerDay: '5' },
  },
  base: {
    ETH: { maxPerSend: '0.01', maxPerDay: '0.02' },
    USDC: { maxPerSend: '2', maxPerDay: '5' },
  },
};

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-approve-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** @param {string} home @param {Record<string, unknown>} [policy] */
function writePolicy(home, policy = POLICY) {
  writeFileSync(policyPath(home), `${JSON.stringify(policy, null, 2)}\n`);
}

/**
 * @param {string} home
 * @param {{ id?: string, now?: Date, cluster?: import('../../src/net/cluster.mjs').Cluster,
 *   network?: 'solana' | 'base', asset?: 'SOL' | 'ETH' | 'USDC',
 *   to?: string, amount?: string }} [options]
 */
function makeRequest(home, options = {}) {
  const {
    id = ID_A, now = NOW, cluster = 'testnet', network = 'solana', asset = 'USDC',
    to = network === 'base' ? BASE_TO : SOL_TO, amount = '1.25',
  } = options;
  return createPending(home, {
    id,
    now,
    intent: { cluster, network, asset, to, amount },
    feeEstimate: network === 'base' ? '0.0001' : '0.000005',
    feeAsset: network === 'base' ? 'ETH' : 'SOL',
    policyMode: 'confirm',
  });
}

/**
 * @param {{ id?: string, cluster?: import('../../src/net/cluster.mjs').Cluster,
 *   network?: 'solana' | 'base', asset?: 'SOL' | 'ETH' | 'USDC',
 *   amount?: string, hash?: string }} [options]
 */
function openRow(options = {}) {
  const {
    id = ID_C, cluster = 'testnet', network = 'solana', asset = 'USDC',
    amount = '0.5', hash = 'sig-usdc',
  } = options;
  return signedRow({
    id,
    ts: NOW.toISOString(),
    cluster,
    network,
    asset,
    amount,
    to: network === 'base' ? BASE_TO : SOL_TO,
    fee: network === 'base' ? '0.0001' : '0.000005',
    feeAsset: network === 'base' ? 'ETH' : 'SOL',
    hash,
    raw: `raw-${hash}`,
  });
}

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
 * A fake stdin stream with the `isTTY` marker the prompt checks.
 * @param {{ tty?: boolean, text?: string }} [options]
 */
function fakeStdin({ tty = false, text = '' } = {}) {
  const stream = Readable.from(text === '' ? [] : [text]);
  return /** @type {Readable & { isTTY?: boolean }} */ (Object.assign(stream, { isTTY: tty }));
}

/** @param {unknown} error @returns {boolean} */
function isUsage(error) {
  assert.ok(error instanceof UsageError);
  assert.equal(exitCodeFor(error), 2);
  return true;
}

/** @param {unknown} error @returns {boolean} */
function isUnusable(error) {
  assert.ok(error instanceof ApprovalUnusable);
  assert.equal(exitCodeFor(error), 12);
  return true;
}

test('makePrompt refuses a non-TTY stdin at construction and writes nothing', () => {
  /** @type {string[]} */ const out = [];
  assert.throws(
    () => makePrompt({ stdin: fakeStdin(), stdout: (text) => out.push(text) }),
    (error) => isUsage(error) && /terminal/.test(/** @type {Error} */ (error).message),
  );
  assert.deepEqual(out, []);
});

test('makePrompt maps EOF to UsageError after writing the prompt', async () => {
  /** @type {string[]} */ const out = [];
  const prompt = makePrompt({
    stdin: fakeStdin({ tty: true }),
    stdout: (text) => out.push(text),
  });
  const view = {
    id: ID_A, cluster: 'testnet', network: 'solana', asset: 'USDC', to: SOL_TO, amount: '1.25',
    remainingToday: '5', expiresAt: new Date(NOW.getTime() + TTL_MS).toISOString(),
  };

  await assert.rejects(prompt(view), isUsage);
  assert.match(out.join(''), /type the amount to approve: $/);
});

test('approveRequest shows the remaining limit plus one R20 note per same-asset open row', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  appendRow(home, openRow({ id: ID_B, asset: 'USDC', amount: '0.5', hash: 'sig-usdc' }));
  appendRow(home, openRow({ id: ID_C, asset: 'SOL', amount: '0.1', hash: 'sig-sol' }));
  appendRow(home, openRow({ id: ID_D, network: 'base', asset: 'USDC', amount: '0.4', hash: 'sig-base' }));
  appendRow(home, openRow({
    id: ID_E, cluster: 'mainnet', asset: 'USDC', amount: '0.7', hash: 'sig-mainnet',
  }));

  /** @type {import('../../src/cli/render/approve.mjs').ApproveView | undefined} */ let captured;
  const result = await approveRequest({
    home, id: ID_A, now: NOW, cluster: 'testnet',
    prompt: async (view) => { captured = view; return '1.25'; },
  });

  assert.deepEqual(result, { id: ID_A, approved: true, cluster: 'testnet', kind: 'send' });
  assert.ok(captured);
  assert.equal(captured.cluster, 'testnet');
  assert.equal(captured.remainingToday, '4.5');
  assert.deepEqual(captured.notes, [
    "note: 1 unresolved send holds 0.5 of today's limit; run `status sig-usdc`",
  ]);
  const rendered = renderApprovePrompt(captured);
  assert.match(rendered, /^cluster: testnet$/m);
  assert.match(rendered, /^network: solana \(devnet\)$/m);
  assert.match(rendered, /^remaining today: 4\.50 USDC$/m);
  assert.match(rendered, /note: 1 unresolved send holds 0\.5 of today's limit; run `status sig-usdc`/);
  assert.match(rendered, /^\(the note is informational; approve resolves nothing\)$/m);
  assert.equal(rendered.includes('sig-sol'), false);
  assert.equal(rendered.includes('sig-base'), false);
  assert.equal(rendered.includes('sig-mainnet'), false);
});

test('approveRequest normalizes the typed amount and never signs', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);

  const result = await approveRequest({
    home, id: ID_A, now: NOW, cluster: 'testnet', prompt: async () => '1.2500',
  });

  assert.deepEqual(result, { id: ID_A, approved: true, cluster: 'testnet', kind: 'send' });
  assert.equal(readPending(home, ID_A).approvedAt, NOW.toISOString());
  assert.equal(readRows(home).length, 0);
  assert.equal(existsSync(lockPath(home)), false);
});

test('approveRequest refuses a request from the other cluster before policy or prompt', async () => {
  const home = tempHome();
  const row = makeRequest(home, { cluster: 'mainnet' });
  const before = readFileSync(pendingPath(home, ID_A), 'utf8');

  await assert.rejects(
    approveRequest({
      home, id: ID_A, now: NOW, cluster: 'testnet',
      prompt: async () => { throw new Error('must not prompt'); },
    }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable);
      assert.equal(error.reason, 'approval-unusable');
      assert.equal(exitCodeFor(error), 12);
      assert.match(error.message, /mainnet/);
      assert.match(error.message, /testnet/);
      assert.match(error.message, /nothing was signed/);
      assert.equal(error.detail.id, ID_A);
      assert.equal(error.detail.cause, 'cluster-mismatch');
      assert.equal(error.detail.requestCluster, 'mainnet');
      assert.equal(error.detail.activeCluster, 'testnet');
      return true;
    },
  );
  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), before);
  assert.equal('approvedAt' in readPending(home, ID_A), false);
  assert.equal(existsSync(lockPath(home)), false);

  writePolicy(home);
  const approved = captureIo();
  const approvedCode = await dispatch(['approve', ID_A, '--code', row.code], {
    home, now: NOW, ...approved.sinks,
  });
  assert.equal(approvedCode, 12);
  assert.equal(approved.out(), '');
  assert.match(approved.err(), /mainnet/);
  assert.match(approved.err(), /testnet/);
  assert.match(approved.err(), /nothing was signed/);
  assert.equal(JSON.parse(readFileSync(pendingPath(home, ID_A), 'utf8')).approvedAt, undefined);

  const cancelled = captureIo();
  const cancelledCode = await dispatch(['cancel', ID_A, '--json'], {
    home, now: NOW, ...cancelled.sinks,
  });
  assert.equal(cancelledCode, 0);
  assert.equal(cancelled.err(), '');
  assert.equal(JSON.parse(cancelled.out()).cluster, 'mainnet');
  assert.equal(existsSync(pendingPath(home, ID_A)), false);
});

test('approveRequest refuses a wrong or invalid typed amount without touching the file', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  const before = readFileSync(pendingPath(home, ID_A), 'utf8');

  await assert.rejects(
    approveRequest({ home, id: ID_A, now: NOW, cluster: 'testnet', prompt: async () => '2.00' }),
    isUsage,
  );
  await assert.rejects(
    approveRequest({ home, id: ID_A, now: NOW, cluster: 'testnet', prompt: async () => 'not-a-number' }),
    isUsage,
  );

  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), before);
  assert.equal('approvedAt' in readPending(home, ID_A), false);
  assert.equal(existsSync(lockPath(home)), false);
});

test('approveRequest approves with the pending code and never prompts', async () => {
  const home = tempHome();
  writePolicy(home);
  const row = makeRequest(home);
  let prompted = false;

  const result = await approveRequest({
    home, id: ID_A, now: NOW, cluster: 'testnet',
    code: ` ${row.code.toLowerCase()} `,
    prompt: async () => { prompted = true; return '1.25'; },
  });

  assert.deepEqual(result, { id: ID_A, approved: true, cluster: 'testnet', kind: 'send' });
  assert.equal(prompted, false);
  assert.equal(readPending(home, ID_A).approvedAt, NOW.toISOString());
  assert.equal(readRows(home).length, 0);
  assert.equal(existsSync(lockPath(home)), false);
});

test('approveRequest refuses a wrong code, changes nothing and never prompts', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  const before = readFileSync(pendingPath(home, ID_A), 'utf8');

  await assert.rejects(
    approveRequest({
      home, id: ID_A, now: NOW, cluster: 'testnet', code: 'ZZZZZZ',
      prompt: async () => { throw new Error('must not prompt'); },
    }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(error.reason, 'code-mismatch');
      assert.equal(exitCodeFor(error), 2);
      return true;
    },
  );

  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), before);
  assert.equal('approvedAt' in readPending(home, ID_A), false);
  assert.equal(existsSync(lockPath(home)), false);
});

test('approveRequest lazily unlinks expired requests and refuses an unknown id', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  makeRequest(home, { id: ID_B, now: new Date(NOW.getTime() - TTL_MS - 1_000) });

  const result = await approveRequest({
    home, id: ID_A, now: NOW, cluster: 'testnet', prompt: async () => '1.25',
  });
  assert.deepEqual(result, { id: ID_A, approved: true, cluster: 'testnet', kind: 'send' });
  assert.equal(existsSync(pendingPath(home, ID_B)), false);
  assert.equal(existsSync(pendingPath(home, ID_A)), true);

  await assert.rejects(
    approveRequest({
      home, id: ID_B, now: NOW, cluster: 'testnet', prompt: async () => '1.25',
    }),
    isUnusable,
  );
  assert.equal(existsSync(lockPath(home)), false);
});

test('approve without a TTY through dispatch exits 2 and changes nothing', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  const before = readFileSync(pendingPath(home, ID_A), 'utf8');
  const io = captureIo();

  const code = await dispatch(['approve', ID_A], {
    home, now: NOW, stdin: fakeStdin(), ...io.sinks,
  });

  assert.equal(code, 2);
  assert.match(io.err(), /terminal/);
  assert.equal(io.out(), '');
  assert.equal(existsSync(lockPath(home)), false);
  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), before);
});

test('dispatch approve --code approves without a TTY', async () => {
  const home = tempHome();
  writePolicy(home);
  const row = makeRequest(home);
  const io = captureIo();

  const code = await dispatch(['approve', ID_A, '--code', row.code], {
    home, now: NOW, stdin: fakeStdin(), ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  assert.match(io.out(), new RegExp(`approved ${ID_A}`));
  assert.match(io.out(), new RegExp(`^next: agent-pocket-money send --request ${ID_A}$`, 'm'));
  assert.equal(readPending(home, ID_A).approvedAt, NOW.toISOString());
  assert.equal(existsSync(lockPath(home)), false);
});

test('dispatch approve --code with a wrong code exits 2 and leaves the request pending', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  const before = readFileSync(pendingPath(home, ID_A), 'utf8');
  const io = captureIo();

  const code = await dispatch(['approve', ID_A, '--code', 'ZZZZZZ'], {
    home, now: NOW, stdin: fakeStdin(), ...io.sinks,
  });

  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /code does not match/);
  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), before);
  assert.equal(existsSync(lockPath(home)), false);
});

test('dispatch approve --code for an unknown request is exit 12', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  const io = captureIo();

  const code = await dispatch(['approve', ID_D, '--code', 'ABCDEF'], {
    home, now: NOW, stdin: fakeStdin(), ...io.sinks,
  });

  assert.equal(code, 12);
  assert.equal(io.out(), '');
  assert.equal(existsSync(lockPath(home)), false);
});

test('cancelRequest unlinks an unapproved request and returns its terms', async () => {
  const home = tempHome();
  makeRequest(home);

  const result = await cancelRequest({ home, id: ID_A, now: NOW });

  assert.deepEqual(result, {
    id: ID_A, cancelled: true, cluster: 'testnet',
    network: 'solana', asset: 'USDC', amount: '1.25',
  });
  assert.equal(existsSync(pendingPath(home, ID_A)), false);
  assert.throws(() => readPending(home, ID_A), isUnusable);
  assert.equal(existsSync(lockPath(home)), false);
});

test('cancelRequest removes an approved request too', async () => {
  const home = tempHome();
  makeRequest(home);
  approvePending(home, ID_A, NOW);

  const result = await cancelRequest({ home, id: ID_A, now: new Date(NOW.getTime() + 60_000) });

  assert.equal(result.cancelled, true);
  assert.equal(result.cluster, 'testnet');
  assert.equal(existsSync(pendingPath(home, ID_A)), false);
  assert.equal(existsSync(lockPath(home)), false);
});

test('cancelRequest refuses an expired request and leaves it on disk', async () => {
  const home = tempHome();
  makeRequest(home);

  await assert.rejects(
    cancelRequest({ home, id: ID_A, now: new Date(NOW.getTime() + TTL_MS) }),
    isUnusable,
  );
  assert.equal(existsSync(pendingPath(home, ID_A)), true);
  assert.equal(readPending(home, ID_A).id, ID_A);
  assert.equal(existsSync(lockPath(home)), false);
});

test('listPending returns live requests oldest first and unlinks expired files under the lock', async () => {
  const home = tempHome();
  makeRequest(home, { id: ID_A });
  makeRequest(home, { id: ID_B, now: new Date(NOW.getTime() + 60_000) });
  makeRequest(home, { id: ID_C, now: new Date(NOW.getTime() - TTL_MS - 1_000) });
  approvePending(home, ID_B, NOW);
  const liveBytes = readFileSync(pendingPath(home, ID_A), 'utf8');

  const view = await listPending({ home, now: NOW });

  assert.deepEqual(view.requests.map((request) => request.id), [ID_A, ID_B]);
  assert.deepEqual(view.requests[0], {
    id: ID_A, cluster: 'testnet', network: 'solana', asset: 'USDC', amount: '1.25', to: SOL_TO,
    expiresAt: new Date(NOW.getTime() + TTL_MS).toISOString(), approved: false,
  });
  assert.equal(view.requests[1]?.approved, true);
  assert.equal(existsSync(pendingPath(home, ID_C)), false);
  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), liveBytes);
  assert.equal(existsSync(lockPath(home)), false);
});

test('listPending with only live requests takes no lock and writes nothing', async () => {
  const home = tempHome();
  makeRequest(home);
  const before = readFileSync(pendingPath(home, ID_A), 'utf8');
  writeFileSync(lockPath(home), 'another process\n');

  const view = await listPending({ home, now: NOW });

  assert.deepEqual(view.requests.map((request) => request.id), [ID_A]);
  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), before);
  assert.equal(existsSync(lockPath(home)), true);
  rmSync(lockPath(home), { force: true });
});

test('dispatch approve with a TTY approves and prints the next command', async () => {
  const home = tempHome();
  writePolicy(home);
  makeRequest(home);
  const io = captureIo();

  const code = await dispatch(['approve', ID_A], {
    home, now: NOW, stdin: fakeStdin({ tty: true, text: '1.2500\n' }), ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  const out = io.out();
  assert.match(out, /^request: 01ARZ3NDEKTSV4RRFFQ69G5FAV$/m);
  assert.match(out, /^cluster: testnet$/m);
  assert.match(out, /^network: solana \(devnet\)$/m);
  assert.match(out, /^remaining today: 5\.00 USDC$/m);
  assert.match(out, /type the amount to approve: /);
  assert.match(out, new RegExp(`approved ${ID_A}`));
  assert.match(out, new RegExp(`^next: agent-pocket-money send --request ${ID_A}$`, 'm'));
  assert.equal(readPending(home, ID_A).approvedAt, NOW.toISOString());
  assert.equal(existsSync(lockPath(home)), false);
});

test('dispatch approve uses the active mainnet cluster and prints its label', async () => {
  const home = tempHome();
  writePolicy(home, { ...POLICY, cluster: 'mainnet' });
  makeRequest(home, { cluster: 'mainnet' });
  const io = captureIo();

  const code = await dispatch(['approve', ID_A], {
    home, now: NOW, stdin: fakeStdin({ tty: true, text: '1.25\n' }), ...io.sinks,
  });

  assert.equal(code, 0);
  assert.equal(io.err(), '');
  assert.match(io.out(), /^cluster: mainnet$/m);
  assert.match(io.out(), /^network: solana \(mainnet\)$/m);
  assert.equal(readPending(home, ID_A).approvedAt, NOW.toISOString());
  assert.equal(existsSync(lockPath(home)), false);
});

test('dispatch cancel prints the human block and the exact JSON object', async () => {
  const home = tempHome();
  makeRequest(home);
  makeRequest(home, { id: ID_B, amount: '2', cluster: 'mainnet' });

  const human = captureIo();
  const humanCode = await dispatch(['cancel', ID_B], { home, now: NOW, ...human.sinks });
  assert.equal(humanCode, 0);
  assert.equal(human.err(), '');
  assert.match(human.out(), new RegExp(`^request: ${ID_B}$`, 'm'));
  assert.match(human.out(), /^cluster: mainnet$/m);
  assert.match(human.out(), /^network: solana \(mainnet\)$/m);
  assert.match(human.out(), /^cancelled; nothing was signed$/m);

  const json = captureIo();
  const jsonCode = await dispatch(['cancel', ID_A, '--json'], { home, now: NOW, ...json.sinks });
  assert.equal(jsonCode, 0);
  assert.equal(json.err(), '');
  assert.deepEqual(JSON.parse(json.out()), {
    id: ID_A, cancelled: true, cluster: 'testnet',
    network: 'solana', asset: 'USDC', amount: '1.25',
  });
  assert.equal(existsSync(pendingPath(home, ID_A)), false);
});

test('dispatch pending prints the human table and the exact JSON view', async () => {
  const home = tempHome();
  makeRequest(home, { id: ID_A });
  makeRequest(home, { id: ID_B, amount: '2', cluster: 'mainnet' });
  approvePending(home, ID_B, NOW);
  const beforeA = readFileSync(pendingPath(home, ID_A), 'utf8');

  const human = captureIo();
  assert.equal(await dispatch(['pending'], { home, now: NOW, ...human.sinks }), 0);
  assert.match(human.out(), /^id\s+cluster\s+network\s+asset\s+amount\s+to\s+expires\s+approved$/m);
  assert.match(human.out(), new RegExp(`^${ID_A}\\s+testnet\\s+solana\\s+USDC\\s+1\\.25\\s+${SOL_TO}\\s+12:15\\s+no$`, 'm'));
  assert.match(human.out(), new RegExp(`^${ID_B}\\s+mainnet\\s+solana\\s+USDC\\s+2\\s+${SOL_TO}\\s+12:15\\s+yes$`, 'm'));

  const json = captureIo();
  assert.equal(await dispatch(['pending', '--json'], { home, now: NOW, ...json.sinks }), 0);
  assert.equal(json.err(), '');
  assert.deepEqual(JSON.parse(json.out()), {
    requests: [
      {
        id: ID_A, cluster: 'testnet', network: 'solana', asset: 'USDC', amount: '1.25', to: SOL_TO,
        expiresAt: new Date(NOW.getTime() + TTL_MS).toISOString(), approved: false,
      },
      {
        id: ID_B, cluster: 'mainnet', network: 'solana', asset: 'USDC', amount: '2', to: SOL_TO,
        expiresAt: new Date(NOW.getTime() + TTL_MS).toISOString(), approved: true,
      },
    ],
  });
  assert.equal(readFileSync(pendingPath(home, ID_A), 'utf8'), beforeA);
});

test('dispatch approve, cancel and pending enforce their positional rules', async () => {
  const home = tempHome();
  makeRequest(home);
  const tty = fakeStdin({ tty: true, text: '1.25\n' });

  for (const argv of [['approve'], ['approve', ID_A, ID_B]]) {
    const io = captureIo();
    assert.equal(await dispatch(argv, { home, now: NOW, stdin: tty, ...io.sinks }), 2);
    assert.equal(io.out(), '');
    assert.match(io.err(), /exactly one request id/);
  }

  for (const argv of [['cancel'], ['cancel', ID_A, ID_B]]) {
    const io = captureIo();
    assert.equal(await dispatch(argv, { home, now: NOW, ...io.sinks }), 2);
    assert.equal(io.out(), '');
    assert.match(io.err(), /exactly one request id/);
  }

  const pendingIo = captureIo();
  assert.equal(await dispatch(['pending', ID_A], { home, now: NOW, ...pendingIo.sinks }), 2);
  assert.equal(pendingIo.out(), '');
  assert.match(pendingIo.err(), /no positional/);
  assert.equal(existsSync(lockPath(home)), false);
});
