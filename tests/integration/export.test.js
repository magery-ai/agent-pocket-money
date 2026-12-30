import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { clusterKeyPath, keysDir, policyPath } from '../../src/shared/paths.mjs';
import { exportKey } from '../../src/ops/export.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

const DAY = '2026-12-12';
const NOW = new Date(`${DAY}T12:00:00.000Z`);
const SOLANA_KEY = 'aa'.repeat(32);
const BASE_KEY = 'bb'.repeat(32);
const POLICY = {
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
  base: {
    ETH: { maxPerSend: '0.5', maxPerDay: '1' },
    USDC: { maxPerSend: '10', maxPerDay: '100' },
  },
};

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-export-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return realpathSync(home);
}

/** @param {string} home */
function seedKeys(home) {
  writeKeyFile(clusterKeyPath(home, 'testnet', 'solana'), SOLANA_KEY);
  writeKeyFile(clusterKeyPath(home, 'testnet', 'base'), BASE_KEY);
}

/** @param {string} home @param {Record<string, unknown>} policy */
function writePolicy(home, policy) {
  const path = policyPath(home);
  if (existsSync(path)) chmodSync(path, 0o644);
  writeFileSync(path, `${JSON.stringify(policy, null, 2)}\n`);
  chmodSync(path, 0o444);
}

/** @returns {{ solana: import('../helpers/fake-adapter.mjs').FakeAdapter, base: import('../helpers/fake-adapter.mjs').FakeAdapter }} */
function fakeAdapters() {
  return {
    solana: makeFakeAdapter({ network: 'solana', balances: { SOL: '1' } }),
    base: makeFakeAdapter({ network: 'base', balances: { ETH: '1' } }),
  };
}

/**
 * @param {string[]} argv
 * @param {string} home
 * @returns {Promise<{ code: number, out: () => string, err: () => string }>}
 */
async function run(argv, home) {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ const err = [];
  const code = await dispatch(argv, {
    home, adapters: fakeAdapters(), now: NOW,
    stdout: (text) => out.push(text), stderr: (text) => err.push(text),
  });
  return { code, out: () => out.join(''), err: () => err.join('') };
}

test('export writes the same key to a new 0600 file and prints no hex', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, POLICY);
  const out = join(tempHome(), 'base.key');
  const source = clusterKeyPath(home, 'testnet', 'base');
  const before = readFileSync(source);

  const result = await run(['export', '--network', 'base', '--out', out], home);

  assert.equal(result.code, 0, result.err());
  assert.equal(readFileSync(out, 'utf8'), BASE_KEY);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  assert.equal(result.out().includes(BASE_KEY), false);
  assert.equal(result.err().includes(BASE_KEY), false);
  assert.ok(result.out().includes('exported: base (sepolia)'));
  assert.ok(result.out().includes(`key file: ${out}`));
  assert.ok(result.out().includes(`restore with: import --network base --key-file ${out}`));
  assert.deepEqual(readFileSync(source), before);
  assert.equal(statSync(source).mode & 0o777, 0o600);
});

test('export --json prints the view, with no key material, and resolves a relative --out', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, POLICY);
  const directory = tempHome();
  const adapters = fakeAdapters();
  /** @type {string[]} */ const out = [];
  const where = process.cwd();
  process.chdir(directory);
  let code = 1;
  try {
    code = await dispatch(['export', '--network', 'base', '--out', 'copied.key', '--json'], {
      home, adapters, now: NOW, stdout: (text) => out.push(text), stderr: () => {},
    });
  } finally {
    process.chdir(where);
  }

  assert.equal(code, 0);
  const view = JSON.parse(out.join(''));
  assert.deepEqual(Object.keys(view).sort(), ['address', 'cluster', 'network', 'out']);
  assert.equal(view.cluster, 'testnet');
  assert.equal(view.network, 'base');
  assert.equal(view.out, join(directory, 'copied.key'));
  assert.equal(view.address, adapters.base.addressOf(BASE_KEY));
  assert.equal(JSON.stringify(view).includes(BASE_KEY), false);
});

test('export refuses an existing --out, including a symlink, and writes nothing', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, POLICY);
  const directory = tempHome();
  const taken = join(directory, 'taken.key');
  writeFileSync(taken, 'someone-elses-bytes');
  chmodSync(taken, 0o600);
  const link = join(directory, 'link.key');
  symlinkSync(join(directory, 'nowhere.key'), link);

  const exists = await run(['export', '--network', 'base', '--out', taken], home);
  assert.equal(exists.code, 2);
  assert.match(exists.err(), /--out .*taken\.key exists; export refuses to overwrite/);
  assert.equal(readFileSync(taken, 'utf8'), 'someone-elses-bytes');

  const symlink = await run(['export', '--network', 'base', '--out', link], home);
  assert.equal(symlink.code, 2);
  assert.match(symlink.err(), /exists; export refuses to overwrite/);
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.equal(existsSync(join(directory, 'nowhere.key')), false);
});

test('export refuses an --out inside the state home', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, POLICY);
  const nested = join(home, 'keys', 'testnet', 'copy.key');
  const outside = join(tempHome(), 'copy.key');

  const nestedRun = await run(['export', '--network', 'base', '--out', nested], home);
  assert.equal(nestedRun.code, 2);
  assert.match(nestedRun.err(), /is inside the wallet directory/);
  assert.match(nestedRun.err(), /export to a path outside the wallet directory/);
  assert.equal(existsSync(nested), false);

  const outsideRun = await run(['export', '--network', 'base', '--out', outside], home);
  assert.equal(outsideRun.code, 0, outsideRun.err());
  assert.equal(readFileSync(outside, 'utf8'), BASE_KEY);
});

test('export refuses a source key that group or others can read', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, POLICY);
  const source = clusterKeyPath(home, 'testnet', 'base');
  chmodSync(source, 0o644);
  const out = join(tempHome(), 'base.key');

  const result = await run(['export', '--network', 'base', '--out', out], home);

  assert.equal(result.code, 2);
  assert.match(result.err(), new RegExp(`chmod 600 ${source}`));
  assert.equal(existsSync(out), false);
  assert.equal(statSync(source).mode & 0o777, 0o644);
});

test('export names a missing key and refuses usage without --network or --out', async () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  const directory = tempHome();
  const out = join(directory, 'base.key');

  const missing = await run(['export', '--network', 'base', '--out', out], home);
  assert.equal(missing.code, 2);
  assert.match(missing.err(), /base key file .* does not exist/);
  assert.equal(existsSync(out), false);

  assert.equal((await run(['export', '--out', out], home)).code, 2);
  assert.equal((await run(['export', '--network', 'base'], home)).code, 2);
  assert.equal((await run(['export', '--network', 'polygon', '--out', out], home)).code, 2);
  assert.equal((await run(['export', 'extra', '--network', 'base', '--out', out], home)).code, 2);
  assert.equal(existsSync(out), false);
});

test('an exported key imports into another home and restores the same address', async () => {
  const home = tempHome();
  seedKeys(home);
  writePolicy(home, POLICY);
  const out = join(tempHome(), 'base.key');
  assert.equal((await run(['export', '--network', 'base', '--out', out], home)).code, 0);

  const other = tempHome();
  const address = fakeAdapters().base.addressOf(BASE_KEY);
  const imported = await run(['import', '--network', 'base', '--key-file', out], other);
  assert.equal(imported.code, 0, imported.err());
  assert.ok(imported.out().includes(`address:  ${address}`));
  const received = await run(['receive', '--network', 'base'], other);
  assert.equal(received.code, 0, received.err());
  assert.ok(received.out().includes(address));
  assert.equal(readFileSync(clusterKeyPath(other, 'testnet', 'base'), 'utf8'), BASE_KEY);
});

test('the export op returns the view without the hex and reads a legacy key from where it lives', async () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  writeKeyFile(join(keysDir(home), 'base.key'), BASE_KEY);
  const out = join(tempHome(), 'legacy.key');

  const view = await exportKey({ home, cluster: 'testnet', network: 'base', out, adapters: fakeAdapters() });

  assert.deepEqual(Object.keys(view).sort(), ['address', 'cluster', 'network', 'out']);
  assert.equal('hex' in view, false);
  assert.equal(view.out, out);
  assert.equal(readFileSync(out, 'utf8'), BASE_KEY);
  assert.equal(statSync(out).mode & 0o777, 0o600);
});

test('export --cluster picks the key of the named cluster and cannot upgrade the policy', async () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  seedKeys(home);
  writeKeyFile(clusterKeyPath(home, 'mainnet', 'base'), 'cc'.repeat(32));
  const upgrade = join(tempHome(), 'up.key');

  const refused = await run(['export', '--network', 'base', '--out', upgrade, '--cluster', 'mainnet'], home);
  assert.equal(refused.code, 2);
  assert.match(refused.err(), /--cluster mainnet needs a mainnet policy/);
  assert.equal(existsSync(upgrade), false);

  const testKey = join(tempHome(), 'test.key');
  const on = await run(['export', '--network', 'base', '--out', testKey, '--cluster', 'testnet'], home);
  assert.equal(on.code, 0, on.err());
  assert.ok(on.out().includes(`key file: ${testKey}`));
  assert.equal(readFileSync(testKey, 'utf8'), BASE_KEY);

  const bogus = await run(['export', '--network', 'base', '--out', join(tempHome(), 'x.key'), '--cluster', 'stage'], home);
  assert.equal(bogus.code, 2);
  assert.match(bogus.err(), /unknown cluster "stage"/);

  const mainnetHome = tempHome();
  writePolicy(mainnetHome, { ...POLICY, cluster: 'mainnet' });
  writeKeyFile(clusterKeyPath(mainnetHome, 'mainnet', 'base'), 'cc'.repeat(32));
  const main = join(tempHome(), 'main.key');
  const up = await run(['export', '--network', 'base', '--out', main], mainnetHome);
  assert.equal(up.code, 0, up.err());
  assert.equal(readFileSync(main, 'utf8'), 'cc'.repeat(32));
  assert.equal(up.out().includes('cc'.repeat(32)), false);
  assert.equal(readFileSync(testKey, 'utf8'), BASE_KEY);
});

test('export refuses an --out inside a keys directory that is a symlink out of the home', async () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  const realKeys = join(tempHome(), 'real-keys');
  mkdirSync(realKeys, { mode: 0o700 });
  symlinkSync(realKeys, join(home, 'keys'));
  seedKeys(home);
  assert.equal(existsSync(join(realKeys, 'testnet', 'base.key')), true);

  const smuggled = join(realKeys, 'testnet', 'copy.key');
  const result = await run(['export', '--network', 'base', '--out', smuggled], home);
  assert.equal(result.code, 2);
  assert.match(result.err(), /is inside the wallet keys directory/);
  assert.equal(existsSync(smuggled), false);

  const away = join(tempHome(), 'copy.key');
  assert.equal((await run(['export', '--network', 'base', '--out', away], home)).code, 0);
  assert.equal(readFileSync(away, 'utf8'), BASE_KEY);
});

test('export reports an unusable --out destination as a usage error, not a bug', async () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  seedKeys(home);
  const blocker = join(tempHome(), 'blocker.key');
  writeFileSync(blocker, BASE_KEY);
  chmodSync(blocker, 0o600);
  const read = join(tempHome(), 'read-only');
  mkdirSync(read, { mode: 0o700 });

  const through = await run(['export', '--network', 'base', '--out', join(blocker, 'sub', 'key.key')], home);
  assert.equal(through.code, 2);
  assert.match(through.err(), /cannot be written \(ENOTDIR\)/);
  assert.equal(through.out(), '');
  assert.equal(through.err().includes(BASE_KEY), false);

  chmodSync(read, 0o500);
  const unwritable = await run(['export', '--network', 'base', '--out', join(read, 'base.key')], home);
  chmodSync(read, 0o700);
  assert.equal(unwritable.code, 2);
  assert.match(unwritable.err(), /cannot be written \(EACCES\)/);
  assert.equal(unwritable.out(), '');
  assert.equal(unwritable.err().includes(BASE_KEY), false);
  assert.equal(readdirNames(read).length, 0);
});

test('export names the key file when it holds something that is not a key', async () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  mkdirSync(join(home, 'keys', 'testnet'), { recursive: true, mode: 0o700 });
  const source = clusterKeyPath(home, 'testnet', 'base');
  writeFileSync(source, `${BASE_KEY.toUpperCase()}\n`);
  chmodSync(source, 0o600);
  const out = join(tempHome(), 'base.key');

  const result = await run(['export', '--network', 'base', '--out', out], home);

  assert.equal(result.code, 2);
  assert.match(result.err(), new RegExp(`key file ${source} does not hold 64 lowercase hex characters`));
  assert.equal(result.err().includes(BASE_KEY), false);
  assert.equal(result.out(), '');
  assert.equal(existsSync(out), false);
});

test('export creates the parent directories of the copy and keeps them owner-only', async () => {
  const home = tempHome();
  writePolicy(home, POLICY);
  seedKeys(home);
  const root = tempHome();
  const out = join(root, 'backup', 'wallet-1', 'base.key');

  const result = await run(['export', '--network', 'base', '--out', out], home);

  assert.equal(result.code, 0, result.err());
  assert.equal(readFileSync(out, 'utf8'), BASE_KEY);
  assert.equal(statSync(out).mode & 0o777, 0o600);
  assert.equal(statSync(join(root, 'backup')).mode & 0o777, 0o700);
  assert.equal(statSync(dirname(out)).mode & 0o777, 0o700);
});

/** @param {string} directory @returns {string[]} */
function readdirNames(directory) {
  return readdirSync(directory);
}
