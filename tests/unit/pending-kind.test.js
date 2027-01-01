import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import {
  createPending,
  findPendingByIntentHash,
  listPending,
  pendingKind,
  readPending,
} from '../../src/ledger/pending.mjs';
import { ApprovalUnusable } from '../../src/shared/errors.mjs';
import { intentHash } from '../../src/shared/json.mjs';
import { pendingPath } from '../../src/shared/paths.mjs';

/**
 * One approval flow, two kinds of request (design: x402 §9). The file is the
 * contract: a `send` file written by this release is byte-identical to one written
 * by 0.3.x, an x402 file adds the endpoint the consent was given for, and a file
 * this release would not write is inert rather than interpreted.
 */

const NOW = new Date('2026-12-12T12:00:00.000Z');
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const SELLER = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed';
const HOST = 'api.example.com';
const URL_A = 'https://api.example.com/premium';
const URL_B = 'https://api.example.com/other';

/** @typedef {import('../../src/net/cluster.mjs').Cluster} Cluster */
/** @typedef {import('../../src/ledger/pending.mjs').PendingIntent} PendingIntent */
/** @typedef {import('../../src/ledger/pending.mjs').X402Request} X402Request */

/** The 0.3.x keys, in the order the old file wrote them. */
const SEND_KEYS = ['amount', 'asset', 'cluster', 'code', 'createdAt', 'expiresAt', 'feeAsset',
  'feeEstimate', 'id', 'intentHash', 'network', 'policyMode', 'to', 'v'];

/** @type {PendingIntent} */
const SEND = { cluster: 'testnet', network: 'base', asset: 'USDC', to: SELLER, amount: '0.05' };
/** @type {X402Request} */
const X402 = { kind: 'x402', host: HOST, url: URL_A, method: 'GET' };
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** @param {number} n @returns {string} a valid ULID, unique for small n */
function idAt(n) {
  return `01ARZ3NDEKTSV4RRFFQ69G5F${B32[Math.floor(n / 32)]}${B32[n % 32]}`;
}

/** @returns {string} a fresh, isolated state home; the real one is never used */
function tempHome() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-kind-'));
}

/**
 * @param {string} home
 * @param {string} id
 * @param {PendingIntent} intent
 * @param {X402Request} [request] an x402 endpoint; absent means a send
 */
function make(home, id, intent, request) {
  return createPending(home, {
    id,
    now: NOW,
    intent,
    feeEstimate: request === undefined ? '0.0001' : '0',
    feeAsset: intent.network === 'base' ? 'ETH' : 'SOL',
    policyMode: 'confirm',
    ...(request === undefined ? {} : { request }),
  });
}

/** @param {string} home @param {string} id @param {string} [url] */
function makeX402(home, id, url) {
  if (url === undefined) return make(home, id, SEND, X402);
  return make(home, id, SEND, { ...X402, url, host: new URL(url).host });
}

/**
 * Hand-edit a written file the way an attacker or a bug would: `null` deletes a
 * key, anything else replaces it.
 *
 * @param {string} home
 * @param {string} id
 * @param {Record<string, unknown>} over
 * @returns {Record<string, unknown>}
 */
function rewrite(home, id, over) {
  const path = pendingPath(home, id);
  const row = /** @type {Record<string, unknown>} */ (JSON.parse(readFileSync(path, 'utf8')));
  for (const [key, value] of Object.entries(over)) {
    if (value === null) delete row[key];
    else row[key] = value;
  }
  writeFileSync(path, `${JSON.stringify(row)}\n`);
  return row;
}

/** @param {string} cause @returns {(error: unknown) => boolean} */
function unusable(cause) {
  return (error) => {
    assert.ok(error instanceof ApprovalUnusable, String(error));
    assert.equal(exitCodeFor(error), 12);
    assert.equal(/** @type {ApprovalUnusable} */ (error).detail?.cause, cause);
    return true;
  };
}

test('a send request is written exactly as 0.3.x wrote it', () => {
  const home = tempHome();
  const row = make(home, ID_A, SEND);
  assert.equal(pendingKind(row), 'send');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(pendingPath(home, ID_A), 'utf8'))).sort(),
    SEND_KEYS, 'no new key in a file a 0.3 reader already trusts');
  assert.equal(row.intentHash, '2366f07235421cb94b2905c2493cd71624fd31aa151bcf24179f7a37d191f0ac',
    'the hash of a send does not move when a second kind of request appears');
});

test('an x402 request stores the endpoint the consent was given for', () => {
  const home = tempHome();
  const row = makeX402(home, ID_A);
  assert.equal(pendingKind(row), 'x402');
  assert.equal(row.url, URL_A);
  assert.equal(row.host, HOST);
  assert.equal(row.method, 'GET');
  assert.equal(row.feeEstimate, '0');
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(pendingPath(home, ID_A), 'utf8'))).sort(),
    [...SEND_KEYS, 'host', 'kind', 'method', 'url'].sort());

  const read = readPending(home, ID_A);
  assert.equal(read.url, URL_A);
  assert.equal(pendingKind(read), 'x402');
});

test('the resource separates an x402 intent from the same terms as a send', () => {
  assert.equal(intentHash(SEND), intentHash({ ...SEND, resource: undefined }));
  assert.notEqual(intentHash({ ...SEND, resource: `GET ${URL_A}` }), intentHash(SEND));
  assert.notEqual(intentHash({ ...SEND, resource: `GET ${URL_A}` }),
    intentHash({ ...SEND, resource: `POST ${URL_A}` }));
  assert.equal(intentHash({ ...SEND, resource: `GET ${URL_A}` }),
    intentHash({ ...SEND, resource: `GET ${URL_A}` }), 'and it stays deterministic');
});

test('two x402 requests for one endpoint dedupe, two endpoints do not', () => {
  const home = tempHome();
  const first = makeX402(home, ID_A);
  assert.equal(findPendingByIntentHash(home, first.intentHash, 'testnet', NOW, 'x402')?.id, ID_A);
  assert.equal(findPendingByIntentHash(home, intentHash({ ...SEND, resource: `GET ${URL_B}` }),
    'testnet', NOW, 'x402'), null, 'another url is another purchase');

  const second = makeX402(home, ID_B, URL_B);
  assert.notEqual(second.intentHash, first.intentHash);
  assert.deepEqual(listPending(home).map((row) => row.id), [ID_A, ID_B]);
});

test('a dedupe search looks inside one kind only', () => {
  const home = tempHome();
  const pay = makeX402(home, ID_A);
  const send = make(home, ID_B, SEND);
  rewrite(home, ID_A, { intentHash: send.intentHash });

  assert.equal(findPendingByIntentHash(home, send.intentHash, 'testnet', NOW)?.id, ID_B,
    'a send finds the send, not the pay request wearing its hash');
  assert.equal(findPendingByIntentHash(home, pay.intentHash, 'testnet', NOW, 'x402'), null,
    'and the pay request is no longer reachable by its own hash, which it never had');
});

test('a file without a kind reads as a send and is never rewritten', () => {
  const home = tempHome();
  makeX402(home, ID_A);
  const path = pendingPath(home, ID_A);
  rewrite(home, ID_A, { kind: null, host: null, url: null, method: null });
  const bytes = readFileSync(path, 'utf8');

  const row = readPending(home, ID_A);
  assert.equal(pendingKind(row), 'send');
  assert.equal(row.url, undefined);
  assert.equal(readFileSync(path, 'utf8'), bytes, 'reading writes nothing');
});

test('a kind this tool does not know makes the request inert', () => {
  const home = tempHome();
  const kinds = ['send ', 'SEND', 'x402 ', 'upto', 'exact', '', true, 2, ['x402'], {}];
  for (const [index, kind] of kinds.entries()) {
    const id = idAt(index);
    makeX402(home, id);
    rewrite(home, id, { kind });
    assert.throws(() => readPending(home, id), unusable('kind'), `refused ${String(kind)}`);
  }
  assert.deepEqual(listPending(home), [], 'a directory of them lists as empty');
});

test('an explicit send kind is honest only without an endpoint', () => {
  const home = tempHome();
  make(home, ID_A, SEND);
  rewrite(home, ID_A, { kind: 'send' });
  assert.equal(pendingKind(readPending(home, ID_A)), 'send');

  makeX402(home, ID_B);
  rewrite(home, ID_B, { kind: 'send' });
  assert.throws(() => readPending(home, ID_B), unusable('terms'), 'a send with a url is not a send');
});

test('an x402 request without its endpoint is unusable', () => {
  const home = tempHome();
  const broken = [
    { url: null },
    { host: null },
    { method: null },
    { url: '' },
    { url: 'api.example.com/premium' },
    { url: 'ftp://api.example.com/premium' },
    { url: 'https://api.example.com/premium?token=0xdeadbeef' },
    { url: 'https://api.example.com/premium#fragment' },
    { url: URL_A, host: 'other.test' },
    { host: 'API.EXAMPLE.COM' },
    { method: 'delete' },
    { method: 'DELETE' },
    { method: '' },
    { method: 1 },
  ];
  for (const [index, over] of broken.entries()) {
    const id = idAt(index + 10);
    makeX402(home, id);
    rewrite(home, id, over);
    assert.throws(() => readPending(home, id), unusable('terms'), `refused ${JSON.stringify(over)}`);
  }
  assert.deepEqual(listPending(home), [], 'none of them is listed either');
});

test('a port is part of the endpoint, and so is its absence', () => {
  const home = tempHome();
  const urls = [
    'https://api.example.com:8443/premium', 'http://127.0.0.1:3000/x', 'http://localhost/x',
  ];
  for (const [index, url] of urls.entries()) {
    const host = new URL(url).host;
    make(home, idAt(index + 1), SEND, { kind: 'x402', host, url, method: 'GET' });
    const row = readPending(home, idAt(index + 1));
    assert.equal(row.url, url);
    assert.equal(row.host, host, `the host is the url's own, port included: ${url}`);
  }
});
