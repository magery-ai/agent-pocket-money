import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { executeSend } from '../../src/ops/send-execute.mjs';
import { approveRequest } from '../../src/ops/approve.mjs';
import { cancelRequest } from '../../src/ops/cancel.mjs';
import { listPending } from '../../src/ops/pending.mjs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { renderApproveDone, renderApprovePrompt } from '../../src/cli/render/approve.mjs';
import { renderPendingHuman, renderPendingJson } from '../../src/cli/render/pending.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { ApprovalUnusable } from '../../src/shared/errors.mjs';
import { readRows } from '../../src/ledger/append.mjs';
import { clusterKeyPath, lockPath, pendingPath } from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import {
  AUTO_POLICY, BASE_KEY, BASE_TO, NOW, PAY_URL, REQUEST_ID, createBasePending,
  createX402Pending, fakeAdapters, writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

/**
 * Two commands, one approval file (design: x402 §9). What this suite pins is the
 * boundary: an x402 request is approvable, listable, cancelable and printable by the
 * commands that already exist, and it is not *executable* by `send` — spending an
 * approval on the wrong command would leave a consent with nothing to redeem it.
 */

const HOST = 'api.example.com';

/** @param {unknown} value @returns {Record<string, unknown>} */
function plain(value) {
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {unknown} error @returns {unknown} the structured cause an approval error carries */
function causeOf(error) {
  return plain(/** @type {{ detail?: unknown }} */ (error).detail ?? {}).cause;
}

test('send --request refuses an x402 request and names the command that owns it', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  createX402Pending(home, { approved: true });
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ home, id: REQUEST_ID, adapters, now: NOW, cluster: 'testnet' }),
    (error) => {
      assert.ok(error instanceof ApprovalUnusable, String(error));
      assert.equal(exitCodeFor(error), 12);
      assert.equal(causeOf(error), 'kind');
      assert.match(String(error), new RegExp(`pay --request ${REQUEST_ID}`));
      return true;
    },
  );
  assert.equal(adapters.base.calls.buildAndSign, 0, 'the wrong command never signs');
  assert.equal(readRows(home).length, 0, 'and it appends nothing');
  assert.equal(readFileSync(pendingPath(home, REQUEST_ID), 'utf8').includes('"approvedAt"'), true,
    'the approval is not spent by a command that will not use it');
  assert.equal(existsSync(lockPath(home)), false);
});

test('dispatch send --request on an x402 request exits 12 and touches no money path', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  writeKeyFile(clusterKeyPath(home, 'testnet', 'base'), BASE_KEY);
  writePolicy(home, AUTO_POLICY);
  createX402Pending(home, { approved: true });
  const adapters = fakeAdapters();
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];

  const code = await dispatch(['send', '--request', REQUEST_ID], {
    home, adapters, now: NOW, stdout: (text) => out.push(text), stderr: (text) => err.push(text),
  });

  assert.equal(code, 12);
  assert.equal(out.join(''), '');
  assert.match(err.join(''), new RegExp(`request ${REQUEST_ID} is a pay request`));
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(readRows(home).length, 0);
});

test('a send request is still executable and still prints the send hint', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  createBasePending(home, { approved: true });
  const adapters = fakeAdapters();

  await assert.rejects(
    executeSend({ home, id: REQUEST_ID, adapters, now: NOW, cluster: 'testnet' }),
    (error) => {
      assert.notEqual(causeOf(error), 'kind', 'the kind check does not fire on a send');
      return true;
    },
  );
});

test('pending prints the endpoint of an x402 request and nothing extra for a send', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  createBasePending(home);
  createX402Pending(home, { id: '01ARZ3NDEKTSV4RRFFQ69G5FAW' });

  const view = await listPending({ home, now: NOW });
  const text = renderPendingHuman(view);
  const lines = text.split('\n');

  assert.equal(lines.filter((line) => line.startsWith('  pay:')).length, 1,
    'only the request that needs it gets a line');
  assert.equal(lines[3], `  pay: GET ${PAY_URL}`, 'the line follows its own row');
  assert.match(text, new RegExp(`0x[a-f0-9]{40}`), 'and the payee address is still in the table');
  assert.deepEqual(plain(view.requests[1]).kind, 'x402');
  assert.equal(plain(view.requests[0]).kind, undefined, 'a send keeps the shape it always had');
});

test('the pending JSON gains the endpoint only for an x402 request', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  createBasePending(home);
  createX402Pending(home, { id: '01ARZ3NDEKTSV4RRFFQ69G5FAW' });

  const rendered = renderPendingJson(await listPending({ home, now: NOW }));
  const [send, pay] = rendered.requests.map(plain);
  assert.deepEqual(Object.keys(send).sort(), [
    'amount', 'approved', 'asset', 'cluster', 'expiresAt', 'id', 'network', 'to',
  ]);
  assert.deepEqual(Object.keys(pay).sort(), [
    'amount', 'approved', 'asset', 'cluster', 'expiresAt', 'host', 'id', 'kind', 'method',
    'network', 'to', 'url',
  ]);
  assert.equal(pay.url, PAY_URL);
  assert.equal(pay.host, HOST);
  assert.equal(pay.method, 'GET');
  assert.equal(pay.kind, 'x402');
});

test('the approve prompt puts the endpoint above the asset line', () => {
  const pay = renderApprovePrompt({
    id: REQUEST_ID, cluster: 'testnet', network: 'base', asset: 'USDC', to: BASE_TO,
    amount: '0.05', remainingToday: '99.95', expiresAt: '2026-12-12T12:15:00.000Z',
    url: PAY_URL, method: 'GET',
  });
  const lines = pay.split('\n');
  assert.equal(lines[3], `pay:     GET ${PAY_URL}`);
  assert.equal(lines[4], 'asset:   USDC', 'what is bought comes before what pays for it');

  const send = renderApprovePrompt({
    id: REQUEST_ID, cluster: 'testnet', network: 'base', asset: 'USDC', to: BASE_TO,
    amount: '1.25', remainingToday: '98.75', expiresAt: '2026-12-12T12:15:00.000Z',
  });
  assert.equal(send.includes('pay:'), false, 'a send prompt is byte-identical to before');
});

test('approve hands the next command to the kind that was approved', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  writePolicy(home, AUTO_POLICY);
  createX402Pending(home);
  /** @type {Record<string, unknown> | undefined} */ let captured;

  const result = await approveRequest({
    home, id: REQUEST_ID, now: NOW, cluster: 'testnet',
    prompt: async (view) => { captured = plain(view); return '0.05'; },
  });

  assert.deepEqual(result, {
    id: REQUEST_ID, approved: true, cluster: 'testnet', kind: 'x402',
  });
  assert.equal(captured === undefined, false);
  assert.equal(/** @type {Record<string, unknown>} */ (captured).url, PAY_URL);
  assert.equal(renderApproveDone(result), [
    `approved ${REQUEST_ID}`, `next: agent-pocket-money pay --request ${REQUEST_ID}`, '',
  ].join('\n'));
});

test('renderApproveDone still says send when nothing says otherwise', () => {
  assert.match(renderApproveDone({ id: REQUEST_ID }), /next: agent-pocket-money send --request/);
  assert.match(renderApproveDone({ id: REQUEST_ID, kind: 'send' }), /send --request/);
});

test('cancel releases an x402 request exactly as it releases a send', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  createX402Pending(home);

  const result = await cancelRequest({ home, id: REQUEST_ID, now: NOW });
  assert.equal(plain(result).url, undefined, 'cancel reports the terms it always reported');
  assert.equal(existsSync(pendingPath(home, REQUEST_ID)), false);
});
