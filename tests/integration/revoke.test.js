import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { appendRow, readRows } from '../../src/ledger/append.mjs';
import {
  expiredRow,
  failedRow,
  revokedRow,
  settledRow,
  signedRow,
  x402Row,
} from '../../src/ledger/schema.mjs';
import { ledgerPath, policyPath } from '../../src/shared/paths.mjs';
import { withLock } from '../../src/ledger/lock.mjs';
import { revoke } from '../../src/ops/revoke.mjs';
import { UsageError } from '../../src/shared/errors.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';
import {
  SELLER_PAY_TO, fakeSeller, priced, settled, x402Adapters,
} from '../helpers/fake-seller.mjs';

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const BASE_TO = '0xabcdef0123456789abcdef0123456789abcdef01';
const SOL_TO = '9yPq4gGhZ8Qm2V7xK5wJ3nB6cD1eF0aT';
const SOLANA_ADDRESS = 'So11111111111111111111111111111111111111112';
/** The seller of every scripted offer, in the form the ledger canonically stores. */
const SELLER = SELLER_PAY_TO.toLowerCase();
const ID_A = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const ID_B = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const ID_C = '01ARZ3NDEKTSV4RRFFQ69G5FAX';
const ID_D = '01ARZ3NDEKTSV4RRFFQ69G5FAY';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-revoke-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** @param {string} home */
function seedKeys(home) {
  writeKeyFile(join(home, 'keys', 'testnet', 'solana.key'), SOLANA_KEY);
  writeKeyFile(join(home, 'keys', 'testnet', 'base.key'), BASE_KEY);
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writePolicy(home, policy) {
  const path = policyPath(home);
  if (existsSync(path)) chmodSync(path, 0o644);
  writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`);
  chmodSync(path, 0o444);
}

const ALLOWLIST_POLICY = {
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

/** @typedef {import('../helpers/fake-adapter.mjs').FakeAdapter} FakeAdapter */
/** @typedef {{ networks: Array<{ network: string,
  assets: Array<{ symbol: string, remainingToday: string }> }> }} BalanceJson */
/** @returns {{ solana: import('../helpers/fake-adapter.mjs').FakeAdapter, base: import('../helpers/fake-adapter.mjs').FakeAdapter }} */
function fakeAdapters() {
  return {
    solana: makeFakeAdapter({ network: 'solana', balances: { SOL: '1', USDC: '100' } }),
    base: makeFakeAdapter({ network: 'base', balances: { ETH: '1', USDC: '100' } }),
  };
}

/**
 * @param {string} home
 * @param {{ id?: string, network?: 'solana' | 'base', to?: string, cluster?: string,
 *   amount?: string }} [fields]
 * @returns {void}
 */
function seedSigned(home, fields = {}) {
  const network = fields.network ?? 'base';
  appendRow(home, signedRow({
    id: fields.id ?? ID_A,
    ts: NOW.toISOString(),
    cluster: /** @type {'testnet' | 'mainnet'} */ (fields.cluster ?? 'testnet'),
    network,
    asset: 'USDC',
    amount: fields.amount ?? '1.25',
    to: fields.to ?? (network === 'base' ? BASE_TO : SOL_TO),
    fee: '0.000005',
    feeAsset: network === 'base' ? 'ETH' : 'SOL',
    hash: `hash-${fields.id ?? ID_A}`,
    raw: 'row-raw',
  }));
}

/**
 * One open `x402` row, as an unanswered `pay` would have left it: it reserves the day,
 * it makes its payee known to `allowlist`, and it has no hash to show anybody.
 *
 * @param {string} home @param {{ id?: string, network?: 'solana' | 'base', to?: string,
 *   amount?: string }} [fields]
 * @returns {void}
 */
function seedX402(home, fields = {}) {
  const network = fields.network ?? 'base';
  const to = fields.to ?? (network === 'base' ? BASE_TO : SOL_TO);
  appendRow(home, x402Row({
    id: fields.id ?? ID_A,
    ts: NOW.toISOString(),
    cluster: 'testnet',
    network,
    asset: 'USDC',
    amount: fields.amount ?? '0.05',
    to,
    fee: '0',
    feeAsset: network === 'base' ? 'ETH' : 'SOL',
    host: 'api.example.com',
    url: 'https://api.example.com/premium',
    validBefore: new Date(NOW.getTime() + 60_000).toISOString(),
  }));
}

/**
 * @param {string} home
 * @param {'settled' | 'failed' | 'expired'} type
 * @param {string} id
 * @param {string} ref
 * @returns {void}
 */
function seedResolution(home, type, id, ref) {
  const fields = { id, ts: `${DAY}T12:01:00.000Z`, ref };
  if (type === 'settled') appendRow(home, settledRow({ ...fields, hash: 'h-settled' }));
  if (type === 'failed') appendRow(home, failedRow({ ...fields, error: 'reverted' }));
  if (type === 'expired') appendRow(home, expiredRow({ ...fields, reason: 'blockhash expired' }));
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
 * @param {string[]} argv
 * @param {string} home
 * @param {import('../../src/ops/revoke.mjs').Adapters} [adapters] The fakes this file builds
 *   satisfy the same contract as the real ones, and the x402 helper returns that shape.
 * @returns {Promise<{ code: number, out: () => string, err: () => string }> }
 */
async function run(argv, home, adapters = fakeAdapters(), extra = {}) {
  const io = captureIo();
  const code = await dispatch(argv, { home, adapters, now: NOW, ...extra, ...io.sinks });
  return { code, out: io.out, err: io.err };
}

/** @param {import('../../src/ledger/schema.mjs').Row} row @returns {row is import('../../src/ledger/schema.mjs').RevokedRow} */
const isRevoked = (row) => row.type === 'revoked';

/** @param {string} home @returns {import('../../src/ledger/schema.mjs').RevokedRow[]} */
const revokedRows = (home) => readRows(home).filter(isRevoked);

test('revoke appends one revoked row per open payment to that payee', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A });
  const before = readFileSync(ledgerPath(home));
  const adapters = fakeAdapters();

  const result = await run(['revoke', BASE_TO], home, adapters);

  assert.equal(result.code, 0, result.err());
  assert.ok(result.out().startsWith(`revoked: 1 open payment(s) to ${BASE_TO} on base (sepolia)\n`));
  assert.ok(result.out().includes(ID_A));
  assert.deepEqual(readFileSync(ledgerPath(home)).slice(0, before.length), before);
  const appended = revokedRows(home);
  assert.equal(appended.length, 1);
  assert.equal(appended[0]?.ref, ID_A);
  assert.equal(appended[0]?.type, 'revoked');
  assert.equal(appended[0]?.reason, 'manual');
  assert.equal(adapters.base.calls.buildAndSign, 0);
  assert.equal(adapters.base.calls.broadcast, 0);
  assert.equal(adapters.base.calls.statusOf, 0);
  assert.equal(adapters.base.calls.balanceOf, 0);
  assert.equal(adapters.base.calls.preflight, 0);
  assert.ok(result.out().includes(`hash hash-${ID_A}`));
  assert.equal(existsSync(join(home, 'state.lock')), false);
});

test('a revoked payee is unknown again and the next allowlist send asks for a code', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A });

  const before = await run(['policy', '--json'], home);
  assert.equal(JSON.parse(before.out()).payees, 1);

  const result = await run(['revoke', BASE_TO], home);
  assert.equal(result.code, 0, result.err());

  const after = await run(['policy', '--json'], home);
  assert.equal(JSON.parse(after.out()).payees, 0);
  const send = await run(
    ['send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1'],
    home,
  );
  assert.equal(send.code, 11);
  assert.match(send.out(), /approval required/);
  assert.match(send.out(), /code: {2,}[0-9A-HJKMNP-TV-Z]{6}/);
  assert.equal(send.err(), '');
});

test('revoking twice is a usage error the second time and appends nothing', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A });
  assert.equal((await run(['revoke', BASE_TO], home)).code, 0);
  const before = readFileSync(ledgerPath(home));

  const again = await run(['revoke', BASE_TO], home);

  assert.equal(again.code, 2);
  assert.match(again.err(),
    new RegExp(`no open payment to ${BASE_TO} on testnet; run: .*history --unresolved`));
  assert.deepEqual(readFileSync(ledgerPath(home)), before);
});

test('revoke leaves settled, failed, expired and other-cluster rows untouched', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A, to: BASE_TO });
  seedResolution(home, 'settled', ID_C, ID_A);
  seedSigned(home, { id: ID_B, to: BASE_TO, cluster: 'mainnet' });
  const before = readFileSync(ledgerPath(home));

  const result = await run(['revoke', BASE_TO], home);

  assert.equal(result.code, 2);
  assert.match(result.err(), /no open payment to .* on testnet/);
  assert.deepEqual(readFileSync(ledgerPath(home)), before);

  const mixed = tempHome();
  seedKeys(mixed);
  writePolicy(mixed, ALLOWLIST_POLICY);
  seedSigned(mixed, { id: ID_A, to: BASE_TO });
  seedResolution(mixed, 'failed', ID_C, ID_A);
  seedSigned(mixed, { id: ID_B, to: BASE_TO });
  seedResolution(mixed, 'expired', ID_D, ID_B);

  const settledAgain = await run(['revoke', BASE_TO], mixed);
  assert.equal(settledAgain.code, 2);
  assert.equal(revokedRows(mixed).length, 0);
});

test('revoke --network scopes the match to one network', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A, network: 'base', to: BASE_TO });
  seedSigned(home, { id: ID_B, network: 'solana', to: SOL_TO });
  const adapters = fakeAdapters();

  const wrong = await run(['revoke', SOL_TO, '--network', 'base'], home, adapters);
  assert.equal(wrong.code, 2);
  assert.match(wrong.err(), new RegExp(`no open payment to ${SOL_TO} for base on testnet`));
  assert.equal(revokedRows(home).length, 0);

  const right = await run(['revoke', SOL_TO, '--network', 'solana'], home, adapters);
  assert.equal(right.code, 0, right.err());
  assert.match(right.out(), /on solana \(devnet\)/);
  assert.deepEqual(revokedRows(home).map((row) => row.ref), [ID_B]);
});

test('revoke canonicalizes the address and matches either network without --network', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A, network: 'base', to: BASE_TO });
  seedSigned(home, { id: ID_B, network: 'solana', to: 'shared', amount: '1' });
  seedSigned(home, { id: ID_C, network: 'base', to: 'shared', amount: '1' });

  const mixed = await run(['revoke', '0xABCDef0123456789ABCdEf0123456789AbCdEf01'], home);
  assert.equal(mixed.code, 0, mixed.err());
  assert.ok(mixed.out().startsWith(`revoked: 1 open payment(s) to ${BASE_TO} on base (sepolia)`));
  assert.deepEqual(revokedRows(home).map((row) => row.ref), [ID_A]);

  const both = await run(['revoke', 'shared'], home);
  assert.equal(both.code, 0, both.err());
  assert.match(both.out(), /revoked: 2 open payment\(s\) to shared on both networks/);
  assert.deepEqual(revokedRows(home).map((row) => row.ref), [ID_A, ID_B, ID_C]);
});

test('revoke --json prints the view and history shows the revoked row with its terms', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A, amount: '1.25' });
  const adapters = fakeAdapters();

  const result = await run(['revoke', BASE_TO, '--json'], home, adapters);

  assert.equal(result.code, 0, result.err());
  const view = JSON.parse(result.out());
  assert.deepEqual(Object.keys(view).sort(), ['cluster', 'ids', 'network', 'revoked', 'to']);
  assert.equal(view.cluster, 'testnet');
  assert.equal(view.network, 'base');
  assert.equal(view.to, BASE_TO);
  assert.equal(view.revoked, 1);
  assert.deepEqual(view.ids, revokedRows(home).map((row) => row.id));
  assert.equal(JSON.stringify(view).includes('row-raw'), false);
  assert.equal(JSON.stringify(view).includes('hashes'), false);

  const human = await run(['history'], home, adapters);
  assert.equal(human.code, 0, human.err());
  assert.ok(human.out().includes(`${BASE_TO}  revoked`));

  const json = await run(['history', '--json'], home, adapters);
  const history = /** @type {{ rows: import('../../src/ledger/schema.mjs').Row[] }} */ (JSON.parse(json.out()));
  const shown = history.rows.filter(isRevoked);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].ref, ID_A);
});

test('revoke requires exactly one positional address', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A });

  const none = await run(['revoke'], home);
  assert.equal(none.code, 2);
  assert.match(none.err(), /usage: revoke takes exactly one address/);

  const two = await run(['revoke', BASE_TO, SOL_TO], home);
  assert.equal(two.code, 2);
  assert.match(two.err(), /usage: revoke takes exactly one address/);
  assert.equal(revokedRows(home).length, 0);
});

test('the revoke op rejects an unknown network before it writes anything', async () => {
  const home = tempHome();
  writePolicy(home, ALLOWLIST_POLICY);
  const ledger = ledgerPath(home);
  if (!existsSync(ledger)) writeFileSync(ledger, '');

  await assert.rejects(
    revoke({
      home, cluster: 'testnet', network: 'dogecoin', adapters: fakeAdapters(), now: NOW, address: BASE_TO,
    }),
    (error) => {
      assert.match(/** @type {Error} */ (error).message, /dogecoin/);
      return true;
    },
  );
  assert.equal(statSync(ledger).size, 0);
});

/**
 * Adapters that reject the other chain's address form the way `src/net/base/keys.mjs`
 * and `src/net/solana/keys.mjs` do. The default fake accepts anything, which is how the
 * flagless form of `revoke` looked fine in tests while failing against every real wallet.
 */
function strictAdapters() {
  const base58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
  const evm = /^0x[0-9a-fA-F]{40}$/;
  /** @param {string} text @returns {string} */
  const solanaForm = (text) => {
    if (!base58.test(text)) {
      throw new UsageError('usage', 'usage: address must be a 32-byte base58 Solana address');
    }
    return text;
  };
  /** @param {string} text @returns {string} */
  const baseForm = (text) => {
    if (!evm.test(text)) {
      throw new UsageError('usage', 'usage: address must be a 0x-prefixed 20-byte Ethereum address');
    }
    return text.toLowerCase();
  };
  return {
    solana: makeFakeAdapter({ network: 'solana', balances: { SOL: '1', USDC: '100' },
      normalizeAddress: solanaForm }),
    base: makeFakeAdapter({ network: 'base', balances: { ETH: '1', USDC: '100' },
      normalizeAddress: baseForm }),
  };
}

test('revoke without --network works on the network that can name the address', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A, network: 'base', to: BASE_TO });
  seedSigned(home, { id: ID_B, network: 'solana', to: SOLANA_ADDRESS });

  const mixed = '0xABCDef0123456789ABCdEf0123456789AbCdEf01';
  const evm = await run(['revoke', mixed, '--json'], home, strictAdapters());
  assert.equal(evm.code, 0, evm.err());
  assert.equal(JSON.parse(evm.out()).network, 'base');
  assert.equal(JSON.parse(evm.out()).to, BASE_TO);

  const b58 = await run(['revoke', SOLANA_ADDRESS, '--json'], home, strictAdapters());
  assert.equal(b58.code, 0, b58.err());
  assert.equal(JSON.parse(b58.out()).network, 'solana');
  assert.deepEqual(revokedRows(home).map((row) => row.ref), [ID_A, ID_B]);
});

test('revoke names both address forms when the address is valid for neither', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A, network: 'base', to: BASE_TO });
  const before = readFileSync(ledgerPath(home));

  const result = await run(['revoke', 'not-an-address'], home, strictAdapters());

  assert.equal(result.code, 2);
  assert.match(result.err(), /is not a Solana base58 address or a Base 0x-prefixed Ethereum address/);
  assert.equal(result.out(), '');
  assert.deepEqual(readFileSync(ledgerPath(home)), before);

  const wrongFlag = await run(['revoke', SOLANA_ADDRESS, '--network', 'base'], home, strictAdapters());
  assert.equal(wrongFlag.code, 2);
  assert.match(wrongFlag.err(), /address must be a 0x-prefixed 20-byte Ethereum address/);
  assert.equal(revokedRows(home).length, 0);
});

test('revoke runs under the state lock', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A });
  /** @type {() => void} */
  let release = () => {};
  const held = withLock(home, () => new Promise((resolve) => { release = () => resolve(undefined); }));
  await new Promise((resolve) => setImmediate(resolve));

  const busy = await run(['revoke', BASE_TO], home);
  assert.equal(busy.code, 10);
  assert.equal(revokedRows(home).length, 0);

  release();
  await held;
  assert.equal((await run(['revoke', BASE_TO], home)).code, 0);
  assert.equal(revokedRows(home).length, 1);
});

test('revoke --cluster testnet revokes and a mainnet request is refused without writing', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A });
  seedSigned(home, { id: ID_B, cluster: 'mainnet' });
  const before = readFileSync(ledgerPath(home));

  const up = await run(['revoke', BASE_TO, '--cluster', 'mainnet'], home);
  assert.equal(up.code, 2);
  assert.match(up.err(), /mainnet/);
  assert.deepEqual(readFileSync(ledgerPath(home)), before);

  const on = await run(['revoke', BASE_TO, '--cluster', 'testnet'], home);
  assert.equal(on.code, 0, on.err());
  assert.deepEqual(revokedRows(home).map((row) => row.ref), [ID_A]);
});

test('a payee that also settled stays known after its open row is revoked', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedSigned(home, { id: ID_A, to: BASE_TO });
  seedSigned(home, { id: ID_B, to: BASE_TO, amount: '1' });
  seedResolution(home, 'settled', ID_C, ID_B);

  const result = await run(['revoke', BASE_TO], home);

  assert.equal(result.code, 0, result.err());
  assert.match(result.out(), /revoked: 1 open payment\(s\)/);
  assert.deepEqual(revokedRows(home).map((row) => row.ref), [ID_A]);
  const payees = await run(['policy', '--json'], home);
  assert.equal(JSON.parse(payees.out()).payees, 1);

  const send = await run(
    ['send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1'],
    home,
  );
  assert.equal(send.code, 0, send.err());
});

test('revoke closes an open x402 row, prints no hash, and the payee is a stranger again', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedX402(home, { id: ID_A, to: SELLER });
  const adapters = x402Adapters();

  // One open `x402` row is enough to trust the endpoint: `allowlist` pays it with no code.
  // That is what makes forgetting it worth asserting, and it is why the revoke has to
  // reach these rows — an unanswered payment otherwise keeps the payee trusted.
  const known = await run(['pay', 'https://api.example.com/premium'], home, adapters,
    { fetchImpl: fakeSeller([priced(), settled()]).fetchImpl });
  assert.equal(known.code, 0, known.err());
  assert.equal(JSON.parse((await run(['policy', '--json'], home, adapters)).out()).payees, 1);
  const sellerRows = readRows(home).filter((row) => row.type === 'x402').map((row) => row.id);
  const before = readFileSync(ledgerPath(home));

  const result = await run(['revoke', SELLER_PAY_TO], home, adapters);
  assert.equal(result.code, 0, result.err());
  assert.match(result.out(),
    new RegExp(`^revoked: 1 open payment\\(s\\) to ${SELLER} on base \\(sepolia\\)$`, 'm'));
  assert.ok(result.out().includes(`revoked payment ${sellerRows[0]}`),
    'an x402 row is a payment, not a send');
  assert.equal(result.out().includes('hash 0x'), false, 'there is no hash to print for it');
  assert.equal(before.includes('"type":"x402"'), true, 'the row being closed is really in the ledger');
  assert.deepEqual(readFileSync(ledgerPath(home)).slice(0, before.length), before,
    'a revoke appends; it never rewrites the rows it closes');
  const appended = revokedRows(home).filter((row) => row.ref === sellerRows[0]);
  assert.equal(appended.length, 1, 'the open row from that run is the one that closed');
  assert.equal(appended[0]?.reason, 'manual');
  assert.equal(adapters.base.calls.statusOf, 0, 'revoking asks no chain about an x402 row');
  assert.equal(adapters.base.calls.broadcast, 0, 'and it broadcasts nothing either');

  assert.equal(JSON.parse((await run(['policy', '--json'], home, adapters)).out()).payees, 1,
    'the settled payment keeps the payee trusted: a revoke cannot sell back money that went');

  // Closed means closed everywhere the operator can look: not unresolved, and not
  // revocable a second time.
  const open = await run(['history', '--unresolved', '--json'], home, adapters);
  assert.equal(open.code, 0, open.err());
  assert.equal(open.out().includes(sellerRows[0]), false, 'a revoked payment is no longer unresolved');
  const again = await run(['revoke', SELLER_PAY_TO], home, adapters);
  assert.equal(again.code, 2, 'and a second revoke finds nothing open to close');


  // Reaching `x402` rows must not turn `revoke` into a purge: it still matches one payee.
  // A second payee's open payment and this payee's settled one both survive the next call.
  const stranger = '0x1111111111111111111111111111111111111111';
  appendRow(home, x402Row({
    id: ID_C, ts: NOW.toISOString(), cluster: 'testnet', network: 'base', asset: 'USDC',
    amount: '0.05', to: stranger, fee: '0', feeAsset: 'ETH', host: 'other.example.com',
    url: 'https://other.example.com/premium',
    validBefore: new Date(NOW.getTime() + 60_000).toISOString(),
  }));
  const one = await run(['revoke', stranger], home, adapters);
  assert.equal(one.code, 0, one.err());
  assert.match(one.out(), new RegExp(`revoked payment ${ID_C}`), 'it closes the stranger, once');
  assert.equal(one.out().includes(sellerRows[0]), false, 'and it never revisits this payee');
  assert.equal(revokedRows(home).filter((row) => row.ref === sellerRows[0]).length, 1,
    'so the seller keeps exactly one resolution for a payment with no hash');
});

test('a revoke releases an open x402 reservation and cannot reach a settled one', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, ALLOWLIST_POLICY);
  seedX402(home, { id: ID_A, to: SELLER });
  seedX402(home, { id: ID_B, to: SELLER, amount: '0.10' });
  seedResolution(home, 'settled', ID_C, ID_B);

  /** @returns {Promise<string | undefined>} */
  const remainingToday = async () => {
    const spent = await run(['balance', '--json'], home, x402Adapters());
    const view = /** @type {BalanceJson} */ (JSON.parse(spent.out()));
    const base = view.networks.find((one) => one.network === 'base');
    return base?.assets.find((a) => a.symbol === 'USDC')?.remainingToday;
  };
  assert.equal(await remainingToday(), '99.85', 'both payments hold the day: 0.05 open and 0.10 spent');

  const result = await run(['revoke', SELLER_PAY_TO], home, x402Adapters());
  assert.equal(result.code, 0, result.err());
  assert.deepEqual(revokedRows(home).map((row) => row.ref), [ID_A],
    'the settled payment is history, and a revoke does not reach it');
  assert.ok(result.out().includes(`revoked payment ${ID_A}`));
  assert.equal(result.out().includes(`revoked payment ${ID_B}`), false);
  assert.equal(await remainingToday(), '99.9', 'the released 0.05 is spendable again today');
});
