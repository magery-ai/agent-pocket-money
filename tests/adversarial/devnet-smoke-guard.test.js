import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const SMOKE = fileURLToPath(new URL('../smoke/devnet-smoke.mjs', import.meta.url));

/**
 * @param {Record<string, string | undefined>} env
 * @returns {import('node:child_process').SpawnSyncReturns<string>}
 */
function runSmoke(env) {
  return spawnSync(process.execPath, [SMOKE], {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'pipe'],
    env,
  });
}

test('the devnet smoke refuses to run without its opt-in flag', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  /** @type {Record<string, string | undefined>} */
  const env = { ...process.env, AGENT_POCKET_MONEY_HOME: home };
  delete env.AGENT_POCKET_MONEY_DEVNET_SMOKE;
  delete env.AGENT_POCKET_MONEY_SMOKE_KEY;

  const result = runSmoke(env);

  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /AGENT_POCKET_MONEY_DEVNET_SMOKE=1/);
  assert.equal(result.stderr.includes('\n    at '), false);
});

test('the devnet smoke refuses an opt-in run without a throwaway key', (t) => {
  const home = makeHome();
  t.after(() => removeHome(home));
  /** @type {Record<string, string | undefined>} */
  const env = {
    ...process.env,
    AGENT_POCKET_MONEY_HOME: home,
    AGENT_POCKET_MONEY_DEVNET_SMOKE: '1',
  };
  delete env.AGENT_POCKET_MONEY_SMOKE_KEY;

  const result = runSmoke(env);

  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /AGENT_POCKET_MONEY_SMOKE_KEY/);
});

test('the devnet smoke stays outside the default test glob and scripts.test', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const relative = 'tests/smoke/devnet-smoke.mjs';
  assert.equal(relative.endsWith('.test.js'), false);
  assert.doesNotMatch(relative, /(^|\/)[^/]+\.test\.(js|mjs|cjs)$/);
  assert.equal(typeof pkg.scripts.test, 'string');
  assert.equal(pkg.scripts.test.includes('devnet-smoke'), false);
  assert.equal(pkg.scripts.test.includes('tests/smoke'), false);
});
