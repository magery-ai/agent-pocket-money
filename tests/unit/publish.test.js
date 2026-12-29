import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isForbidden, loadManifest, plan } from '../../scripts/publish-plan.mjs';
import { filesMatch, packedProblems } from '../../scripts/check-package.mjs';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/** The `scripts/` files the mirror ships, read from the manifest so this stays true. */
const SHIPPED_SCRIPTS = loadManifest()
  .paths.filter((entry) => entry.startsWith('scripts/'))
  .map((entry) => entry.slice('scripts/'.length));

const ALLOWED_FILES = {
  'package.json': '{ "name": "temp" }\n',
  'package-lock.json': '{ "lockfileVersion": 3 }\n',
  'README.md': '# readme\n',
  LICENSE: 'MIT\n',
  'SECURITY.md': '# security\n',
  'CHANGELOG.md': '# changelog\n',
  'policy.example.json': '{}\n',
  'bin/agent-pocket-money.mjs': '#!/usr/bin/env node\n',
  'src/ops/install.mjs': 'export const install = 1;\n',
  'skills/agent-pocket-money/SKILL.md': '# skill\n',
  'skills/agent-pocket-money/references/security.md': '# security\n',
  'skills/agent-pocket-money/references/exit-codes.md': '# exit codes\n',
  'assets/logo.png': 'png\n',
  '.github/workflows/release.yml': 'name: release\n',
  '.github/workflows/ci.yml': 'name: ci\n',
  'tsconfig.json': '{ "compilerOptions": {} }\n',
  'tests/unit/example.test.js': "import { test } from 'node:test';\ntest('example', () => {});\n",
};

const FORBIDDEN_FILES = {
  'notes/way-of-work.md': '# notes\n',
  'requests/request.md': 'request\n',
  '.superpowers/sdd/state.md': 'state\n',
  'AGENTS.md': '# agents\n',
  'publish.sh': '#!/usr/bin/env bash\n',
  'keys/solana.key': 'secret\n',
  'secrets/base.key': 'secret\n',
  '.env': 'TOKEN=secret\n',
  '.env.local': 'TOKEN=secret\n',
  'pending/request.json': '{}\n',
};

/** @returns {Record<string, string>} The files the mirror is expected to receive. */
function allowedSource() {
  const scripts = Object.fromEntries(SHIPPED_SCRIPTS.map((name) => [`scripts/${name}`, '//\n']));
  return { ...ALLOWED_FILES, ...scripts };
}

/** @returns {Record<string, string>} */
function sourceFiles() {
  return { ...allowedSource(), ...FORBIDDEN_FILES };
}

/** @returns {string[]} */
function expectedPlan() {
  return Object.keys(allowedSource()).sort();
}

/**
 * @param {string} [prefix]
 * @returns {string}
 */
function makeTemp(prefix = 'pocket-publish-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

/**
 * @param {string} root
 * @param {Record<string, string>} files
 * @returns {void}
 */
function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

/**
 * Build a temp source with the real publish scripts plus allowed and forbidden files.
 *
 * @returns {string}
 */
function makeSource() {
  const root = makeTemp('pocket-publish-source-');
  writeTree(root, sourceFiles());
  mkdirSync(join(root, 'scripts'), { recursive: true });
  for (const name of SHIPPED_SCRIPTS) {
    cpSync(join(ROOT, 'scripts', name), join(root, 'scripts', name));
  }
  chmodSync(join(root, 'scripts', 'publish.sh'), 0o755);
  return root;
}

/**
 * @param {string} dir
 * @param {number} exitCode
 * @returns {string}
 */
function writeGitleaks(dir, exitCode) {
  const path = join(dir, `gitleaks-${exitCode}.sh`);
  const log = join(dir, 'gitleaks.log');
  writeFileSync(
    path,
    `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> '${log}'\nexit ${exitCode}\n`,
  );
  chmodSync(path, 0o755);
  return path;
}

/** @typedef {{ status: number | null, stdout: string, stderr: string }} RunResult */

/**
 * @param {string} source
 * @param {string[]} args
 * @param {Record<string, string>} [env]
 * @returns {RunResult}
 */
function runPublish(source, args, env = {}) {
  const result = spawnSync('bash', [join(source, 'scripts', 'publish.sh'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, CI: '', ...env },
  });
  return /** @type {RunResult} */ (result);
}

/**
 * @param {string} dir
 * @returns {void}
 */
function initGitTarget(dir) {
  mkdirSync(dir, { recursive: true });
  /** @param {string[]} args */
  const run = (args) => {
    const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  run(['init', '-q']);
  run(['config', 'user.email', 'test@example.com']);
  run(['config', 'user.name', 'Test']);
  run(['commit', '--allow-empty', '-qm', 'init']);
}

/**
 * Commit everything currently in a target worktree so the clean check passes.
 *
 * @param {string} dir
 * @returns {void}
 */
function commitAll(dir) {
  for (const args of [['add', '-A'], ['commit', '-qm', 'target']]) {
    const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
}

/**
 * @param {string} root
 * @param {string} [rel]
 * @param {string[]} [found]
 * @returns {string[]}
 */
function allFiles(root, rel = '', found = []) {
  for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const path = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) allFiles(root, path, found);
    else found.push(path);
  }
  return found;
}

test('manifest rejects every forbidden path and accepts the whitelist', () => {
  const manifest = loadManifest();
  for (const rel of [
    'notes/way-of-work.md',
    'requests/request.md',
    '.superpowers/sdd/state.md',
    'AGENTS.md',
    'publish.sh',
    'keys/solana.key',
    'secrets/base.key',
    '.env',
    '.env.local',
    'pending/request.json',
  ]) {
    assert.equal(isForbidden(rel, manifest.forbidden), true, rel);
  }
  for (const rel of Object.keys(allowedSource())) {
    assert.equal(isForbidden(rel, manifest.forbidden), false, rel);
  }
  // A bare forbidden pattern is a root-exact name, so root publish.sh does not
  // blacklist the publish helper the mirror ships.
  assert.equal(isForbidden('publish.sh', manifest.forbidden), true);
  assert.equal(isForbidden('scripts/publish.sh', manifest.forbidden), false);
  for (const entry of manifest.paths) {
    assert.equal(isForbidden(entry, manifest.forbidden), false, entry);
  }
  assert.equal(manifest.paths.includes('scripts/'), false);
  assert.equal(manifest.paths.includes('tests/'), true);
  assert.equal(manifest.paths.includes('tsconfig.json'), true);
  assert.equal(manifest.paths.includes('.github/workflows/ci.yml'), true);
  assert.ok(SHIPPED_SCRIPTS.length > 0);
  for (const name of ['check-size.mjs', 'check-package.mjs', 'check-install.mjs']) {
    assert.equal(manifest.paths.includes(`scripts/${name}`), true, name);
  }
  // Wallet state is refused at any depth, so a scratch home under tests/ cannot ship.
  assert.equal(isForbidden('tests/home/policy.json', manifest.forbidden), true);
  assert.equal(isForbidden('tests/fixtures/ledger.jsonl', manifest.forbidden), true);
  assert.equal(isForbidden('policy.example.json', manifest.forbidden), false);
  assert.equal(manifest.package.forbidden.includes('tests/'), true);
  assert.equal(manifest.package.forbidden.includes('scripts/'), true);
});

test('planner selects exactly the whitelisted regular files', () => {
  const source = makeSource();
  try {
    const files = plan(loadManifest(), source);
    assert.deepEqual(files, expectedPlan());
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

/**
 * `tests/` is a whitelisted tree, so anything dropped inside it is walked: the
 * forbidden list is the only thing between a scratch state home and a public repo.
 */
test('a forbidden path nested in a whitelisted tree aborts the plan', () => {
  for (const rel of [
    'tests/fixtures/keys/solana.key',
    'tests/home/.env.local',
    'tests/home/policy.json',
    'tests/home/ledger.jsonl',
  ]) {
    const source = makeSource();
    try {
      writeTree(source, { [rel]: 'not-for-a-public-repo\n' });
      assert.throws(() => plan(loadManifest(), source), /forbidden/i, rel);
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  }
});

test('planner refuses a path-escaping symlink', () => {
  const source = makeSource();
  try {
    symlinkSync('/etc/passwd', join(source, 'src/escape.mjs'));
    assert.throws(() => plan(loadManifest(), source), /symlink/i);
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test('default invocation is a dry-run that writes nothing', () => {
  const source = makeSource();
  const target = join(makeTemp('pocket-publish-target-'), 'mirror');
  try {
    const gitleaks = writeGitleaks(dirname(target), 0);
    const result = runPublish(source, ['--source', source, '--target', target], {
      GITLEAKS_BIN: gitleaks,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(target), false);
    const lines = result.stdout.trim().split('\n').sort();
    assert.deepEqual(
      lines,
      expectedPlan().map((rel) => `would copy: ${rel}`),
    );
    const log = readFileSync(join(dirname(target), 'gitleaks.log'), 'utf8');
    assert.match(log, /detect --source/);
    assert.match(log, /--redact --no-banner/);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(dirname(target), { recursive: true, force: true });
  }
});

test('--confirm copies exactly the whitelist into a clean git target', () => {
  const source = makeSource();
  const target = join(makeTemp('pocket-publish-target-'), 'mirror');
  try {
    initGitTarget(target);
    const gitleaks = writeGitleaks(dirname(target), 0);
    const result = runPublish(
      source,
      ['--confirm', '--source', source, '--target', target],
      { GITLEAKS_BIN: gitleaks },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(allFiles(target).sort(), expectedPlan());
    assert.deepEqual(
      readFileSync(join(target, 'package.json'), 'utf8'),
      ALLOWED_FILES['package.json'],
    );
    // The mirror runs the suite and the gates itself, so the test tree, the
    // typecheck config, ci.yml and the named publish helpers are copied...
    assert.equal(existsSync(join(target, 'tests', 'unit', 'example.test.js')), true);
    assert.equal(existsSync(join(target, 'tsconfig.json')), true);
    assert.equal(existsSync(join(target, '.github', 'workflows', 'ci.yml')), true);
    for (const name of SHIPPED_SCRIPTS) {
      assert.equal(existsSync(join(target, 'scripts', name)), true, name);
    }
    // ...while the rest of scripts/ and every private directory stays out.
    assert.equal(existsSync(join(target, 'notes')), false);
    assert.equal(existsSync(join(target, 'requests')), false);
    assert.equal(existsSync(join(target, 'AGENTS.md')), false);
    assert.equal(existsSync(join(target, 'publish.sh')), false);
    assert.equal(existsSync(join(target, '.env')), false);
    assert.match(result.stdout, /^copied: package\.json$/m);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(dirname(target), { recursive: true, force: true });
  }
});

test('--confirm refuses a symlinked destination file and writes nothing outside', () => {
  const source = makeSource();
  const root = makeTemp('pocket-publish-target-');
  const target = join(root, 'mirror');
  const outside = join(makeTemp('pocket-publish-outside-'), 'outside.txt');
  try {
    writeFileSync(outside, 'outside bytes\n');
    initGitTarget(target);
    symlinkSync(outside, join(target, 'README.md'));
    commitAll(target);
    const gitleaks = writeGitleaks(root, 0);
    const result = runPublish(
      source,
      ['--confirm', '--source', source, '--target', target],
      { GITLEAKS_BIN: gitleaks },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /refusing symlink destination: README\.md/);
    assert.equal(result.stdout.includes('copied: README.md'), false);
    assert.equal(readFileSync(outside, 'utf8'), 'outside bytes\n');
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
    rmSync(dirname(outside), { recursive: true, force: true });
  }
});

test('--confirm refuses a symlinked destination directory above a planned file', () => {
  const source = makeSource();
  const root = makeTemp('pocket-publish-target-');
  const target = join(root, 'mirror');
  const outsideDir = makeTemp('pocket-publish-outside-');
  try {
    initGitTarget(target);
    symlinkSync(outsideDir, join(target, 'skills'));
    commitAll(target);
    const gitleaks = writeGitleaks(root, 0);
    const result = runPublish(
      source,
      ['--confirm', '--source', source, '--target', target],
      { GITLEAKS_BIN: gitleaks },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /refusing symlink destination: skills\//);
    assert.equal(result.stdout.includes('copied: skills/'), false);
    assert.deepEqual(readdirSync(outsideDir), []);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('a dirty target is refused', () => {
  const source = makeSource();
  const target = join(makeTemp('pocket-publish-target-'), 'mirror');
  try {
    initGitTarget(target);
    writeFileSync(join(target, 'dirty.txt'), 'dirty\n');
    const gitleaks = writeGitleaks(dirname(target), 0);
    const result = runPublish(
      source,
      ['--confirm', '--source', source, '--target', target],
      { GITLEAKS_BIN: gitleaks },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /uncommitted/i);
    assert.equal(existsSync(join(target, 'package.json')), false);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(dirname(target), { recursive: true, force: true });
  }
});

test('a source with uncommitted changes is refused', () => {
  const source = makeSource();
  const target = join(makeTemp('pocket-publish-target-'), 'mirror');
  try {
    initGitTarget(source);
    commitAll(source);
    writeFileSync(join(source, 'tests/scratch.test.js'), '// untracked\n');
    initGitTarget(target);
    const gitleaks = writeGitleaks(dirname(target), 0);
    const result = runPublish(
      source,
      ['--confirm', '--source', source, '--target', target],
      { GITLEAKS_BIN: gitleaks },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /source has uncommitted changes/i);
    assert.equal(existsSync(join(target, 'package.json')), false);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(dirname(target), { recursive: true, force: true });
  }
});

test('--confirm is refused when CI is set', () => {
  const source = makeSource();
  const target = join(makeTemp('pocket-publish-target-'), 'mirror');
  try {
    initGitTarget(target);
    const gitleaks = writeGitleaks(dirname(target), 0);
    const result = runPublish(
      source,
      ['--confirm', '--source', source, '--target', target],
      { CI: '1', GITLEAKS_BIN: gitleaks },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CI/);
    assert.equal(existsSync(join(target, 'package.json')), false);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(dirname(target), { recursive: true, force: true });
  }
});

test('source and target must be separate and not nested', () => {
  const source = makeSource();
  try {
    for (const target of [source, join(source, 'mirror'), dirname(source)]) {
      const result = runPublish(source, ['--source', source, '--target', target]);
      assert.notEqual(result.status, 0, target);
      assert.match(result.stderr, /overlap/i);
    }
  } finally {
    rmSync(source, { recursive: true, force: true });
  }
});

test('a failing gitleaks aborts before any write', () => {
  const source = makeSource();
  const target = join(makeTemp('pocket-publish-target-'), 'mirror');
  try {
    initGitTarget(target);
    const gitleaks = writeGitleaks(dirname(target), 3);
    const result = runPublish(
      source,
      ['--confirm', '--source', source, '--target', target],
      { GITLEAKS_BIN: gitleaks },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /gitleaks/i);
    assert.equal(existsSync(join(target, 'package.json')), false);
    assert.equal(result.stdout.includes('copied:'), false);
  } finally {
    rmSync(source, { recursive: true, force: true });
    rmSync(dirname(target), { recursive: true, force: true });
  }
});

test('check-package passes against this repository', () => {
  const result = spawnSync(process.execPath, [join(ROOT, 'scripts', 'check-package.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /check-package:/);
});

test('check-package logic rejects a mutated whitelist and forbidden pack paths', () => {
  const manifest = loadManifest();
  const expected = manifest.package.files;
  assert.equal(filesMatch(expected, expected), true);
  assert.equal(filesMatch(['bin/'], expected), false);
  assert.equal(filesMatch([...expected, 'notes/'], expected), false);
  assert.deepEqual(
    packedProblems(
      ['package.json', 'README.md', 'LICENSE', 'bin/x.mjs', 'src/x.mjs', 'skills/a/SKILL.md'],
      expected,
      manifest.package.forbidden,
    ),
    [],
  );
  assert.notEqual(
    packedProblems(['tests/unit/x.js'], expected, manifest.package.forbidden).length,
    0,
  );
  assert.notEqual(
    packedProblems(['notes/x.md'], expected, manifest.package.forbidden).length,
    0,
  );
});
