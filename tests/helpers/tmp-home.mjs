import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const REAL_HOME = resolve(homedir());
const REAL_STATE = resolve(REAL_HOME, '.agent-pocket-money');

/**
 * A fresh state home under the system temp directory, wired into
 * `AGENT_POCKET_MONEY_HOME` for the current test process. It refuses to hand
 * back the real home, the real state directory, or any directory inside the
 * real home, so an accidental default is a test failure rather than a write to
 * the developer's wallet (design §6, §14).
 *
 * @param {string} [prefix]
 * @returns {string} absolute temp home
 */
export function makeHome(prefix = 'agent-pocket-money-adv-') {
  const home = resolve(mkdtempSync(join(tmpdir(), prefix)));
  assert.notEqual(home, REAL_HOME, 'test home must not be the real home');
  assert.notEqual(home, REAL_STATE, 'test home must not be the real state home');
  assert.equal(
    home.startsWith(`${REAL_HOME}${sep}`),
    false,
    'test home must not be inside the real home',
  );
  process.env.AGENT_POCKET_MONEY_HOME = home;
  return home;
}

/**
 * Remove a home created by `makeHome`, clearing the env override when it still
 * points at that home. Every test that creates a home cleanup-registers this.
 *
 * @param {string} home
 * @returns {void}
 */
export function removeHome(home) {
  if (process.env.AGENT_POCKET_MONEY_HOME === home) {
    delete process.env.AGENT_POCKET_MONEY_HOME;
  }
  rmSync(home, { recursive: true, force: true });
}
