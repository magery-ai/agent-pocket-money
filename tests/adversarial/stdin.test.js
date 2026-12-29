import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dispatch } from '../../src/cli/dispatch.mjs';
import {
  AUTO_POLICY,
  BASE_TO,
  NOW,
  OPEN_POLICY,
  captureIo,
  fakeAdapters,
  idleStdin,
  pendingFiles,
  seedKeys,
  writePolicy,
} from '../helpers/adversarial.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const BIN = fileURLToPath(new URL('../../bin/agent-pocket-money.mjs', import.meta.url));
const UNKNOWN_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAZ';

/**
 * @param {string[]} argv
 * @param {string} home
 * @returns {import('node:child_process').SpawnSyncReturns<string>}
 */
function runBin(argv, home) {
  return spawnSync(process.execPath, [BIN, ...argv], {
    encoding: 'utf8',
    timeout: 20_000,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, AGENT_POCKET_MONEY_HOME: home },
  });
}

/**
 * Fail fast when an in-process dispatch waits on stdin. True normal completion
 * is covered by `tests/integration/e2e-wallet.test.js`/`e2e-send.test.js` and
 * the opt-in devnet smoke; this race turns any stdin regression into a hard
 * failure instead of a hung suite.
 *
 * @param {Promise<number>} promise
 * @param {string} label
 * @returns {Promise<number>}
 */
async function within(promise, label) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} hung; it probably read stdin`)),
      5_000,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

test('in-process send completes in both modes under a stdin-read timeout race', async (t) => {
  const stdin = idleStdin();
  t.after(() => stdin.destroy());

  const autoHome = makeHome();
  t.after(() => removeHome(autoHome));
  seedKeys(autoHome);
  writePolicy(autoHome, AUTO_POLICY);
  const auto = captureIo();
  assert.equal(await within(dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1', '--json',
  ], { home: autoHome, adapters: fakeAdapters(), now: NOW, stdin, ...auto.sinks }), 'auto send'), 0);
  assert.equal(JSON.parse(auto.out()).outcome, 'settled');
  assert.equal(auto.err(), '');
  assert.deepEqual(pendingFiles(autoHome), []);

  const confirmHome = makeHome();
  t.after(() => removeHome(confirmHome));
  seedKeys(confirmHome);
  writePolicy(confirmHome, OPEN_POLICY);
  const confirm = captureIo();
  assert.equal(await within(dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '2',
  ], { home: confirmHome, adapters: fakeAdapters(), now: NOW, stdin, ...confirm.sinks }), 'confirm send'), 11);
  assert.match(confirm.out(), /^approval required$/m);
  assert.equal(confirm.err(), '');
  assert.equal(pendingFiles(confirmHome).length, 1);
});

test('the real binary reaches pre-send exit 2 and 12 with stdin ignored, never hanging', (t) => {
  // A normal real-binary send needs live RPC, so offline this proves only that
  // the process never reads stdin before failing. The success path is the
  // in-process race above plus the e2e files and opt-in devnet smoke.
  const autoHome = makeHome();
  t.after(() => removeHome(autoHome));
  writePolicy(autoHome, AUTO_POLICY);
  const auto = runBin([
    'send', '--network', 'base', '--asset', 'NOPE', '--to', BASE_TO, '--amount', '1',
  ], autoHome);
  assert.equal(auto.error, undefined);
  assert.equal(auto.signal, null);
  assert.equal(auto.status, 2);
  assert.match(auto.stderr, /unknown asset/);
  assert.equal(auto.stdout, '');

  const confirmHome = makeHome();
  t.after(() => removeHome(confirmHome));
  writePolicy(confirmHome, OPEN_POLICY);
  const confirm = runBin(['send', '--request', UNKNOWN_ID], confirmHome);
  assert.equal(confirm.error, undefined);
  assert.equal(confirm.signal, null);
  assert.equal(confirm.status, 12);
  assert.match(confirm.stderr, /unusable/);
  assert.equal(confirm.stdout, '');
});

test('the real approve without a TTY exits 2, changes nothing and never reads stdin', async (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  seedKeys(home);
  writePolicy(home, OPEN_POLICY);
  const create = captureIo();
  assert.equal(await dispatch([
    'send', '--network', 'base', '--asset', 'USDC', '--to', BASE_TO, '--amount', '1',
  ], { home, adapters: fakeAdapters(), now: NOW, ...create.sinks }), 11);
  const id = /^request: (\S+)$/m.exec(create.out())?.[1];
  assert.equal(typeof id, 'string');
  const before = pendingFiles(home);

  const result = runBin(['approve', /** @type {string} */ (id)], home);

  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /terminal/);
  assert.equal(result.stdout, '');
  assert.deepEqual(pendingFiles(home), before);
});
