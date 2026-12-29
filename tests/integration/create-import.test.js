import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createWallet } from '../../src/ops/create.mjs';
import { importKey } from '../../src/ops/import.mjs';
import { loadPolicy } from '../../src/policy/load.mjs';
import { LockHeld, UsageError } from '../../src/shared/errors.mjs';
import {
  clusterKeyPath,
  keysDir,
  ledgerPath,
  legacyKeyPath,
  lockPath,
  policyPath,
} from '../../src/shared/paths.mjs';
import { ensureInitialState } from '../../src/wallet/init.mjs';
import { readKeyFile } from '../../src/wallet/keys.mjs';
import { runDispatch } from '../helpers/dispatch-run.mjs';
import { makeFakeAdapter } from '../helpers/fake-adapter.mjs';

/** A fresh, isolated state home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-create-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  return home;
}

/** A fresh directory for an imported key file. */
function tempDir() {
  return mkdtempSync(join(tmpdir(), 'agent-pocket-money-import-key-'));
}

/**
 * A fake terminal that yields exactly one line.
 *
 * @param {string} text
 * @returns {Readable & { isTTY: boolean }}
 */
function tty(text) {
  return Object.assign(Readable.from([text]), { isTTY: true });
}

/** Deterministic, offline adapters keyed by network. */
function fakeAdapters() {
  return {
    solana: makeFakeAdapter({ network: 'solana' }),
    base: makeFakeAdapter({ network: 'base' }),
  };
}

/**
 * @param {string} dir
 * @param {string} content
 * @returns {string} path
 */
function writeKeyFile(dir, content) {
  const path = join(dir, 'source.key');
  writeFileSync(path, content, { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

/** @param {string} path @returns {number} */
function modeOf(path) {
  return statSync(path).mode & 0o777;
}

/** Plain closed limits for raw policy fixtures. */
const limits = {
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

/** The closed policy `create` must write. */
const CLOSED_POLICY = {
  cluster: 'testnet',
  legacyLayout: false,
  mode: 'confirm',
  solana: {
    SOL: { maxPerSend: 0n, maxPerDay: 0n },
    USDC: { maxPerSend: 0n, maxPerDay: 0n },
  },
  base: {
    ETH: { maxPerSend: 0n, maxPerDay: 0n },
    USDC: { maxPerSend: 0n, maxPerDay: 0n },
  },
};

test('create writes both keys, a closed 0444 policy, an empty 0600 ledger, and the §8.1 lines', async () => {
  const home = tempHome();
  const adapters = fakeAdapters();
  const result = await createWallet({ home, adapters, cluster: 'testnet' });

  const solanaKey = readKeyFile(clusterKeyPath(home, 'testnet', 'solana'));
  const baseKey = readKeyFile(clusterKeyPath(home, 'testnet', 'base'));
  assert.match(solanaKey, /^[0-9a-f]{64}$/);
  assert.match(baseKey, /^[0-9a-f]{64}$/);
  assert.notEqual(solanaKey, baseKey);

  assert.equal(modeOf(clusterKeyPath(home, 'testnet', 'solana')), 0o600);
  assert.equal(modeOf(clusterKeyPath(home, 'testnet', 'base')), 0o600);
  assert.equal(modeOf(policyPath(home)), 0o444);
  assert.equal(modeOf(ledgerPath(home)), 0o600);
  assert.equal(readFileSync(ledgerPath(home), 'utf8'), '');

  assert.deepEqual(result.addresses, {
    solana: adapters.solana.addressOf(solanaKey),
    base: adapters.base.addressOf(baseKey),
  });
  assert.equal(result.policyPath, policyPath(home));
  assert.equal(result.cluster, 'testnet');
  assert.deepEqual(loadPolicy(home), CLOSED_POLICY);
  assert.equal(JSON.parse(readFileSync(policyPath(home), 'utf8')).cluster, 'testnet');

  assert.deepEqual(result.humanLines, [
    'cluster: testnet',
    `solana (devnet):  ${result.addresses.solana}`,
    `base   (sepolia): ${result.addresses.base}`,
    `policy: ${result.policyPath}`,
    'mode:   confirm (closed until the limits are set)',
    '',
    'The key files are the only copy; copy them yourself, keeping mode 0600.',
    '',
    'to set a limit:',
    `  chmod 0644 ${result.policyPath}`,
    '  write the JSON',
    `  chmod 0444 ${result.policyPath}`,
  ]);
});

test('create refuses when either key exists and overwrites nothing', async () => {
  const home = tempHome();
  const adapters = fakeAdapters();
  await createWallet({ home, adapters, cluster: 'testnet' });

  const solanaBefore = readFileSync(clusterKeyPath(home, 'testnet', 'solana'));
  const baseBefore = readFileSync(clusterKeyPath(home, 'testnet', 'base'));
  const policyBefore = readFileSync(policyPath(home));
  const ledgerBefore = readFileSync(ledgerPath(home));

  await assert.rejects(
    createWallet({ home, adapters, cluster: 'testnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );

  unlinkSync(clusterKeyPath(home, 'testnet', 'base')); // only the solana key now exists
  await assert.rejects(
    createWallet({ home, adapters, cluster: 'testnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );

  assert.deepEqual(readFileSync(clusterKeyPath(home, 'testnet', 'solana')), solanaBefore);
  assert.equal(existsSync(clusterKeyPath(home, 'testnet', 'base')), false);
  assert.deepEqual(readFileSync(policyPath(home)), policyBefore);
  assert.deepEqual(readFileSync(ledgerPath(home)), ledgerBefore);
  assert.match(baseBefore.toString(), /^[0-9a-f]{64}$/);
});

test('create keeps an existing policy and ledger intact (R10)', async () => {
  const home = tempHome();
  const customPolicy = `${JSON.stringify({
    mode: 'auto',
    solana: {
      SOL: { maxPerSend: '1', maxPerDay: '2' },
      USDC: { maxPerSend: '3', maxPerDay: '4' },
    },
    base: {
      ETH: { maxPerSend: '0', maxPerDay: '0' },
      USDC: { maxPerSend: '0', maxPerDay: '0' },
    },
  }, null, 2)}\n`;
  writeFileSync(policyPath(home), customPolicy);
  chmodSync(policyPath(home), 0o444);
  const customLedger = '{"sentinel":true}\n';
  writeFileSync(ledgerPath(home), customLedger, { mode: 0o600 });

  const result = await createWallet({ home, adapters: fakeAdapters(), cluster: 'testnet' });

  assert.equal(result.policyPath, policyPath(home));
  assert.equal(readFileSync(policyPath(home), 'utf8'), customPolicy);
  assert.equal(readFileSync(ledgerPath(home), 'utf8'), customLedger);
  assert.equal(loadPolicy(home).mode, 'auto');
});

test('import solana creates policy and ledger, leaves base absent, and derives the adapter address', async () => {
  const home = tempHome();
  const dir = tempDir();
  const adapters = fakeAdapters();
  const hex = 'ab'.repeat(32);
  const keyFile = writeKeyFile(dir, `  0x${hex.toUpperCase()}\n`);

  const result = await importKey({ home, network: 'solana', keyFile, adapters, cluster: 'testnet' });

  assert.deepEqual(result, {
    cluster: 'testnet',
    network: 'solana',
    address: adapters.solana.addressOf(hex),
    keyPath: clusterKeyPath(home, 'testnet', 'solana'),
  });
  assert.equal(readKeyFile(clusterKeyPath(home, 'testnet', 'solana')), hex);
  assert.equal(modeOf(clusterKeyPath(home, 'testnet', 'solana')), 0o600);
  assert.equal(existsSync(clusterKeyPath(home, 'testnet', 'base')), false);
  assert.equal(modeOf(policyPath(home)), 0o444);
  assert.equal(modeOf(ledgerPath(home)), 0o600);
  assert.equal(readFileSync(ledgerPath(home), 'utf8'), '');
  assert.deepEqual(loadPolicy(home), CLOSED_POLICY);
});

test('a second import for the same network refuses; importing the other network completes the wallet', async () => {
  const home = tempHome();
  const dir = tempDir();
  const adapters = fakeAdapters();
  const solanaHex = '11'.repeat(32);
  const solanaFile = writeKeyFile(dir, `${solanaHex}\n`);
  await importKey({ home, network: 'solana', keyFile: solanaFile, adapters, cluster: 'testnet' });
  const solanaBefore = readFileSync(clusterKeyPath(home, 'testnet', 'solana'));

  await assert.rejects(
    importKey({ home, network: 'solana', keyFile: writeKeyFile(dir, '22'.repeat(32)), adapters, cluster: 'testnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  assert.deepEqual(readFileSync(clusterKeyPath(home, 'testnet', 'solana')), solanaBefore);
  assert.equal(existsSync(clusterKeyPath(home, 'testnet', 'base')), false);

  const baseHex = '33'.repeat(32);
  const baseResult = await importKey({
    home, network: 'base', keyFile: writeKeyFile(dir, baseHex), adapters, cluster: 'testnet',
  });

  assert.deepEqual(baseResult, {
    cluster: 'testnet',
    network: 'base',
    address: adapters.base.addressOf(baseHex),
    keyPath: clusterKeyPath(home, 'testnet', 'base'),
  });
  assert.equal(readKeyFile(clusterKeyPath(home, 'testnet', 'base')), baseHex);
  assert.equal(readKeyFile(clusterKeyPath(home, 'testnet', 'solana')), solanaHex);
  assert.equal(modeOf(policyPath(home)), 0o444);
  assert.equal(modeOf(ledgerPath(home)), 0o600);
});

test('import refuses a key file readable by group or others without echoing it', async () => {
  const home = tempHome();
  const dir = tempDir();
  const hex = 'cd'.repeat(32);
  const keyFile = writeKeyFile(dir, hex);
  chmodSync(keyFile, 0o644);

  await assert.rejects(
    importKey({ home, network: 'solana', keyFile, adapters: fakeAdapters(), cluster: 'testnet' }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(error.reason, 'usage');
      assert.match(error.message, /chmod 600/);
      assert.equal(error.message.includes(hex), false);
      assert.equal(JSON.stringify(error.detail).includes(hex), false);
      return true;
    },
  );

  assert.equal(existsSync(clusterKeyPath(home, 'testnet', 'solana')), false);
  assert.equal(existsSync(policyPath(home)), false);
  assert.equal(existsSync(ledgerPath(home)), false);
});

test('import refuses a non-hex key without echoing it and touches no state files', async () => {
  const home = tempHome();
  const dir = tempDir();
  const bad = 'not-a-key';
  const keyFile = writeKeyFile(dir, bad);

  await assert.rejects(
    importKey({ home, network: 'base', keyFile, adapters: fakeAdapters(), cluster: 'testnet' }),
    (error) => {
      assert.ok(error instanceof UsageError);
      assert.equal(error.reason, 'usage');
      assert.equal(error.message.includes(bad), false);
      assert.equal(JSON.stringify(error.detail).includes(bad), false);
      return true;
    },
  );

  assert.equal(existsSync(clusterKeyPath(home, 'testnet', 'base')), false);
  assert.equal(existsSync(policyPath(home)), false);
  assert.equal(existsSync(ledgerPath(home)), false);
});

test('import rejects an unknown network before touching state', async () => {
  const home = tempHome();
  const dir = tempDir();
  const keyFile = writeKeyFile(dir, 'ef'.repeat(32));

  await assert.rejects(
    importKey({ home, network: 'polygon', keyFile, adapters: fakeAdapters(), cluster: 'testnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  assert.equal(existsSync(policyPath(home)), false);
});

test('create writes the testnet cluster paths and refuses a legacy key without touching it', async () => {
  const home = tempHome();
  mkdirSync(keysDir(home), { recursive: true });
  writeFileSync(legacyKeyPath(home, 'solana'), 'cc'.repeat(32), { mode: 0o600 });
  await assert.rejects(
    createWallet({ home, adapters: fakeAdapters(), cluster: 'testnet' }),
    (e) => e instanceof UsageError && e.reason === 'usage',
  );
  assert.equal(readFileSync(legacyKeyPath(home, 'solana'), 'utf8'), 'cc'.repeat(32));
  assert.equal(existsSync(clusterKeyPath(home, 'testnet', 'solana')), false);

  const fresh = tempHome();
  await createWallet({ home: fresh, adapters: fakeAdapters(), cluster: 'testnet' });
  assert.equal(readFileSync(clusterKeyPath(fresh, 'testnet', 'solana'), 'utf8').length, 64);
  assert.equal(existsSync(legacyKeyPath(fresh, 'solana')), false);
});

test('import refuses a testnet import when the legacy key exists and writes mainnet into its own path', async () => {
  const home = tempHome();
  mkdirSync(keysDir(home), { recursive: true });
  writeFileSync(legacyKeyPath(home, 'solana'), 'ee'.repeat(32), { mode: 0o600 });
  const source = writeKeyFile(tempDir(), 'ff'.repeat(32));
  await assert.rejects(
    importKey({ home, network: 'solana', keyFile: source, adapters: fakeAdapters(), cluster: 'testnet' }),
    (e) => e instanceof UsageError,
  );
  await assert.rejects(
    importKey({ home, network: 'solana', keyFile: source, adapters: fakeAdapters(), cluster: 'mainnet' }),
    (e) => e instanceof UsageError,
  );
  assert.equal(existsSync(clusterKeyPath(home, 'mainnet', 'solana')), false);

  ensureInitialState(home, 'mainnet');
  await importKey({ home, network: 'solana', keyFile: source, adapters: fakeAdapters(), cluster: 'mainnet' });
  assert.equal(readFileSync(clusterKeyPath(home, 'mainnet', 'solana'), 'utf8'), 'ff'.repeat(32));
  assert.equal(readFileSync(legacyKeyPath(home, 'solana'), 'utf8'), 'ee'.repeat(32));
});

test('create and import take the global state lock and never remove a foreign lock', async () => {
  const home = tempHome();
  const dir = tempDir();
  const keyFile = writeKeyFile(dir, 'aa'.repeat(32));
  writeFileSync(lockPath(home), '99999 2026-12-12T00:00:00.000Z\n', { mode: 0o600 });

  await assert.rejects(
    createWallet({ home, adapters: fakeAdapters(), cluster: 'testnet' }),
    (error) => error instanceof LockHeld,
  );
  await assert.rejects(
    importKey({ home, network: 'solana', keyFile, adapters: fakeAdapters(), cluster: 'testnet' }),
    (error) => error instanceof LockHeld,
  );

  assert.equal(existsSync(clusterKeyPath(home, 'testnet', 'solana')), false);
  assert.equal(existsSync(policyPath(home)), false);
  assert.equal(existsSync(lockPath(home)), true);
});

test('create refuses a policy with a different cluster before writing any key', async () => {
  const home = tempHome();
  writeFileSync(policyPath(home), `${JSON.stringify({ cluster: 'testnet', ...limits })}\n`);
  const policyBefore = readFileSync(policyPath(home));
  const keysBefore = existsSync(keysDir(home));
  const result = await runDispatch(['create', '--cluster', 'mainnet'], home, fakeAdapters(), { stdin: tty('mainnet\n') });
  assert.equal(result.code, 2);
  assert.match(result.err, /testnet/);
  assert.match(result.err, /mainnet/);
  assert.match(result.err, new RegExp(policyPath(home)));
  assert.match(result.err, /set "cluster"/);
  assert.match(result.err, /re-run/);
  assert.deepEqual(readFileSync(policyPath(home)), policyBefore);
  assert.equal(existsSync(keysDir(home)), keysBefore);
});

test('a bare create against a mainnet policy refuses and never flips it', async () => {
  const home = tempHome();
  writeFileSync(policyPath(home), `${JSON.stringify({ cluster: 'mainnet', ...limits })}\n`);
  const before = readFileSync(policyPath(home));
  const result = await runDispatch(['create'], home, fakeAdapters());
  assert.equal(result.code, 2);
  assert.match(result.err, /mainnet/);
  assert.match(result.err, /testnet/);
  assert.deepEqual(readFileSync(policyPath(home)), before);
  assert.equal(existsSync(keysDir(home)), false);
});

test('create --cluster mainnet on an existing mainnet policy keeps it and needs the word', async () => {
  const home = tempHome();
  writeFileSync(policyPath(home), `${JSON.stringify({ cluster: 'mainnet', ...limits })}\n`);
  const before = readFileSync(policyPath(home));
  const refused = await runDispatch(['create', '--cluster', 'mainnet'], home, fakeAdapters(), { stdin: tty('no\n') });
  assert.equal(refused.code, 2);
  assert.deepEqual(readFileSync(policyPath(home)), before);
  const ok = await runDispatch(['create', '--cluster', 'mainnet'], home, fakeAdapters(), { stdin: tty('mainnet\n') });
  assert.equal(ok.code, 0);
  assert.deepEqual(readFileSync(policyPath(home)), before);
  assert.equal(existsSync(clusterKeyPath(home, 'mainnet', 'solana')), true);
});

test('create --cluster mainnet needs a TTY and the typed word', async () => {
  const home = tempHome();
  const noTty = await runDispatch(['create', '--cluster', 'mainnet'], home, fakeAdapters(), { stdin: Readable.from(['mainnet\n']) });
  assert.equal(noTty.code, 2);
  assert.equal(existsSync(policyPath(home)), false);
  assert.equal(existsSync(keysDir(home)), false);

  const wrong = await runDispatch(['create', '--cluster', 'mainnet'], home, fakeAdapters(), { stdin: tty('yes\n') });
  assert.equal(wrong.code, 2);
  assert.equal(existsSync(policyPath(home)), false);
  assert.equal(existsSync(keysDir(home)), false);

  const ok = await runDispatch(['create', '--cluster', 'mainnet'], home, fakeAdapters(), { stdin: tty('mainnet\n') });
  assert.equal(ok.code, 0);
  assert.equal(loadPolicy(home).cluster, 'mainnet');
  assert.equal(existsSync(clusterKeyPath(home, 'mainnet', 'solana')), true);
  const lines = ok.out.trimEnd().split('\n');
  assert.deepEqual(lines.slice(0, 6), [
    'mainnet moves real money.',
    'there is no backup and no recovery.',
    'the limits in the policy are the only guard.',
    'your key files are the only copy; keep them safe.',
    'type mainnet to continue:',
    'cluster: mainnet',
  ]);
});

test('bare create with an existing testnet policy keeps it and writes missing testnet keys', async () => {
  const home = tempHome();
  writeFileSync(policyPath(home), `${JSON.stringify({ cluster: 'testnet', ...limits })}\n`);
  const before = readFileSync(policyPath(home));
  const result = await runDispatch(['create'], home, fakeAdapters());
  assert.equal(result.code, 0);
  assert.deepEqual(readFileSync(policyPath(home)), before);
  assert.match(readKeyFile(clusterKeyPath(home, 'testnet', 'solana')), /^[0-9a-f]{64}$/);
  assert.match(readKeyFile(clusterKeyPath(home, 'testnet', 'base')), /^[0-9a-f]{64}$/);
  assert.equal(existsSync(legacyKeyPath(home, 'solana')), false);
});

test('import --cluster mainnet with no policy exits 2 and writes no policy or key', async () => {
  const home = tempHome();
  const source = writeKeyFile(tempDir(), 'ab'.repeat(32));
  const result = await runDispatch(
    ['import', '--network', 'solana', '--key-file', source, '--cluster', 'mainnet'],
    home,
    fakeAdapters(),
  );
  assert.equal(result.code, 2);
  assert.match(result.err, /mainnet/);
  assert.equal(existsSync(policyPath(home)), false);
  assert.equal(existsSync(keysDir(home)), false);
});

test('importKey refuses mainnet without a policy before creating the state home', async () => {
  const parent = tempHome();
  const home = join(parent, 'state');
  const source = writeKeyFile(tempDir(), 'cd'.repeat(32));
  await assert.rejects(
    importKey({ home, network: 'solana', keyFile: source, adapters: fakeAdapters(), cluster: 'mainnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  assert.equal(existsSync(home), false);
});

test('create mainnet refuses a missing confirmation callback without writes', async () => {
  const home = tempHome();
  await assert.rejects(
    createWallet({ home, adapters: fakeAdapters(), cluster: 'mainnet' }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  assert.equal(existsSync(policyPath(home)), false);
  assert.equal(existsSync(keysDir(home)), false);
});

test('create re-reads the policy under the lock after confirmation', async () => {
  const home = tempHome();
  await assert.rejects(
    createWallet({
      home,
      adapters: fakeAdapters(),
      cluster: 'mainnet',
      confirmMainnet: async () => {
        writeFileSync(policyPath(home), `${JSON.stringify({ cluster: 'testnet', ...limits })}\n`);
      },
    }),
    (error) => error instanceof UsageError
      && /mainnet/.test(error.message)
      && /testnet/.test(error.message),
  );
  assert.equal(loadPolicy(home).cluster, 'testnet');
  assert.equal(existsSync(clusterKeyPath(home, 'mainnet', 'solana')), false);
});
