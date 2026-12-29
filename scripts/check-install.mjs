#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SKILL_FILES } from '../src/ops/install.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * @param {string} command
 * @param {string[]} args
 * @param {Record<string, unknown>} [options]
 * @returns {string}
 */
function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', ...options });
}

/** @returns {void} */
function main() {
  const temp = mkdtempSync(join(tmpdir(), 'agent-pocket-money-install-'));
  let tarball = '';
  try {
    const packed = JSON.parse(run('npm', ['pack', '--json'], { cwd: ROOT }));
    tarball = join(ROOT, packed[0].filename);
    const project = join(temp, 'project');
    mkdirSync(project, { recursive: true });
    writeFileSync(
      join(project, 'package.json'),
      `${JSON.stringify({ name: 'install-check', version: '1.0.0', private: true }, null, 2)}\n`,
    );
    run('npm', ['install', '--prefer-offline', '--no-audit', '--no-fund', tarball], {
      cwd: project,
    });
    const bin = join(project, 'node_modules', '.bin', 'agent-pocket-money');
    const version = run(bin, ['--version'], { cwd: project }).trim();
    const expectedVersion = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8'),
    ).version;
    if (version !== expectedVersion) {
      throw new Error(`--version printed ${JSON.stringify(version)}, expected ${expectedVersion}`);
    }
    const openclaw = join(temp, 'openclaw');
    run(bin, ['install', '--agent', 'openclaw'], {
      cwd: project,
      env: {
        ...process.env,
        OPENCLAW_STATE_DIR: openclaw,
        AGENT_POCKET_MONEY_HOME: join(temp, 'state'),
      },
    });
    for (const rel of SKILL_FILES) {
      const installed = readFileSync(
        join(openclaw, 'skills', 'agent-pocket-money', rel),
        'utf8',
      );
      const packaged = readFileSync(join(ROOT, 'skills', 'agent-pocket-money', rel), 'utf8');
      if (installed !== packaged) throw new Error(`installed skill differs: ${rel}`);
    }
    console.log(`check-install: ${version} installed, ${SKILL_FILES.length} skill files copied`);
  } finally {
    if (tarball !== '') rmSync(tarball, { force: true });
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(`check-install: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
