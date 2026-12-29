import { mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installSkill } from '../../src/ops/install.mjs';
import { uninstallSkill } from '../../src/ops/uninstall.mjs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { UsageError } from '../../src/shared/errors.mjs';

const PACKAGE_ROOT = new URL('../../skills/agent-pocket-money/', import.meta.url);

const SKILL_FILES = ['SKILL.md', 'references/exit-codes.md', 'references/security.md'];

/** A fresh temp home; the real home is never used. */
function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agent-pocket-money-install-'));
  assert.notEqual(home, homedir());
  assert.notEqual(home, join(homedir(), '.agent-pocket-money'));
  assert.notEqual(home, join(homedir(), '.claude'));
  return home;
}

/** @param {string} path @returns {number} */
function modeOf(path) {
  return statSync(path).mode & 0o777;
}

/**
 * Every file under `dir`, relative to it, sorted.
 *
 * @param {string} dir
 * @returns {string[]}
 */
function tree(dir) {
  /** @type {string[]} */
  const out = [];
  /**
   * @param {string} current
   * @param {string} prefix
   * @returns {void}
   */
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(join(current, entry.name), rel);
      else out.push(rel);
    }
  };
  walk(dir, '');
  return out.sort();
}

/** Capture stdout from a dispatch call. */
function capture() {
  /** @type {string[]} */
  const calls = [];
  return {
    stdout: (/** @type {string} */ text) => { calls.push(text); },
    text: () => calls.join(''),
  };
}

const ROOTS = {
  claude: (/** @type {string} */ home) => join(home, '.claude', 'skills'),
  openclaw: (/** @type {string} */ home) => join(home, '.openclaw', 'skills'),
  codex: (/** @type {string} */ home) => join(home, '.codex', 'skills'),
};

test('install copies exactly SKILL.md and the two references into each agent root, mode 0644', async () => {
  for (const agent of /** @type {const} */ (['claude', 'openclaw', 'codex'])) {
    const home = tempHome();
    const result = await installSkill({ agent, home, env: {} });
    const target = join(ROOTS[agent](home), 'agent-pocket-money');
    assert.deepEqual(tree(target), SKILL_FILES);
    for (const file of SKILL_FILES) {
      const installed = join(target, file);
      assert.equal(readFileSync(installed, 'utf8'), readFileSync(new URL(file, PACKAGE_ROOT), 'utf8'));
      assert.equal(modeOf(installed), 0o644);
    }
    assert.deepEqual(result.paths, SKILL_FILES.map((file) => join(target, file)));
    assert.equal(result.next, 'agent-pocket-money create');
  }
});

test('env roots win for openclaw and codex; an empty env value means unset', async () => {
  const home = tempHome();
  const openclawState = join(home, 'openclaw-state');
  const codexHome = join(home, 'codex-home');
  const openclaw = await installSkill({ agent: 'openclaw', home, env: { OPENCLAW_STATE_DIR: openclawState } });
  assert.equal(openclaw.paths[0], join(openclawState, 'skills', 'agent-pocket-money', 'SKILL.md'));
  const codex = await installSkill({ agent: 'codex', home, env: { CODEX_HOME: codexHome } });
  assert.equal(codex.paths[0], join(codexHome, 'skills', 'agent-pocket-money', 'SKILL.md'));

  const empty = await installSkill({ agent: 'openclaw', home, env: { OPENCLAW_STATE_DIR: '', CODEX_HOME: '' } });
  assert.equal(empty.paths[0], join(home, '.openclaw', 'skills', 'agent-pocket-money', 'SKILL.md'));
  const emptyCodex = await installSkill({ agent: 'codex', home, env: { OPENCLAW_STATE_DIR: '', CODEX_HOME: '' } });
  assert.equal(emptyCodex.paths[0], join(home, '.codex', 'skills', 'agent-pocket-money', 'SKILL.md'));
});

test('install rejects an unknown agent before writing anything', () => {
  const home = tempHome();
  assert.throws(
    () => installSkill({ agent: 'nope', home, env: {} }),
    (error) => error instanceof UsageError && error.reason === 'usage',
  );
  assert.deepEqual(readdirSync(home), []);
});

test('install is idempotent and leaves no extra files', async () => {
  const home = tempHome();
  await installSkill({ agent: 'claude', home, env: {} });
  await installSkill({ agent: 'claude', home, env: {} });
  assert.deepEqual(tree(join(home, '.claude', 'skills', 'agent-pocket-money')), SKILL_FILES);
});

test('uninstall removes the known files and empty directories, leaving user files untouched', async () => {
  const home = tempHome();
  await installSkill({ agent: 'claude', home, env: {} });
  const target = join(home, '.claude', 'skills', 'agent-pocket-money');
  writeFileSync(join(target, 'references', 'keep.md'), 'mine\n');
  writeFileSync(join(target, 'notes.txt'), 'mine\n');

  const result = await uninstallSkill({ agent: 'claude', home, env: {} });
  assert.deepEqual(result.removed, SKILL_FILES.map((file) => join(target, file)));
  assert.deepEqual(tree(target), ['notes.txt', 'references/keep.md']);
  assert.equal(readFileSync(join(target, 'notes.txt'), 'utf8'), 'mine\n');
  assert.equal(readFileSync(join(target, 'references', 'keep.md'), 'utf8'), 'mine\n');
});

test('uninstall removes the empty agent directory after a clean install and is idempotent', async () => {
  const home = tempHome();
  await installSkill({ agent: 'codex', home, env: {} });
  const target = join(home, '.codex', 'skills', 'agent-pocket-money');
  const first = await uninstallSkill({ agent: 'codex', home, env: {} });
  assert.deepEqual(first.removed, SKILL_FILES.map((file) => join(target, file)));
  assert.equal(statSync(join(home, '.codex', 'skills')).isDirectory(), true);
  assert.throws(() => statSync(target), { code: 'ENOENT' });
  const second = await uninstallSkill({ agent: 'codex', home, env: {} });
  assert.deepEqual(second.removed, []);
});

test('uninstall on a never-installed root reports nothing to remove and exits 0', async () => {
  const home = tempHome();
  const sink = capture();
  const code = await dispatch(['uninstall', '--agent', 'claude'], {
    userHome: home,
    env: {},
    stdout: sink.stdout,
    stderr: () => {},
  });
  assert.equal(code, 0);
  assert.equal(sink.text(), 'nothing to remove\n');
});

test('dispatch installs into a temp home and prints the exact block', async () => {
  const home = tempHome();
  const stateHome = tempHome();
  const sink = capture();
  const code = await dispatch(['install', '--agent', 'claude'], {
    home: stateHome,
    userHome: home,
    env: {},
    stdout: sink.stdout,
    stderr: () => {},
  });
  assert.equal(code, 0);
  const target = join(home, '.claude', 'skills', 'agent-pocket-money');
  assert.equal(sink.text(), [
    'installed: claude',
    `skill:     ${target}/SKILL.md`,
    `reference: ${target}/references/exit-codes.md`,
    `reference: ${target}/references/security.md`,
    'next:      agent-pocket-money create',
    '',
  ].join('\n'));
  assert.deepEqual(tree(target), SKILL_FILES);
  assert.deepEqual(readdirSync(stateHome), []);
});

test('dispatch uninstalls and prints one removed line per file', async () => {
  const home = tempHome();
  await installSkill({ agent: 'claude', home, env: {} });
  const target = join(home, '.claude', 'skills', 'agent-pocket-money');
  const sink = capture();
  const code = await dispatch(['uninstall', '--agent', 'claude'], {
    userHome: home,
    env: {},
    stdout: sink.stdout,
    stderr: () => {},
  });
  assert.equal(code, 0);
  assert.equal(sink.text(), SKILL_FILES.map((file) => `removed: ${join(target, file)}\n`).join(''));
});

test('dispatch rejects a missing or unknown --agent with exit 2 and writes nothing', async () => {
  const home = tempHome();
  for (const argv of [
    ['install'],
    ['uninstall'],
    ['install', '--agent', 'nope'],
    ['uninstall', '--agent', 'nope'],
  ]) {
    const sink = capture();
    const code = await dispatch(argv, {
      userHome: home,
      env: {},
      stdout: sink.stdout,
      stderr: () => {},
    });
    assert.equal(code, 2);
    assert.equal(sink.text(), '');
  }
  assert.deepEqual(readdirSync(home), []);
});

test('installed output never names node_modules and the target holds only the three skill files', async () => {
  const home = tempHome();
  const sink = capture();
  await dispatch(['install', '--agent', 'openclaw'], {
    userHome: home,
    env: { OPENCLAW_STATE_DIR: join(home, 'state') },
    stdout: sink.stdout,
    stderr: () => {},
  });
  assert.equal(sink.text().includes('node_modules'), false);
  const target = join(home, 'state', 'skills', 'agent-pocket-money');
  assert.deepEqual(tree(target), SKILL_FILES);
  assert.equal(tree(target).some((file) => /\.(mjs|js|json)$/.test(file)), false);
});
