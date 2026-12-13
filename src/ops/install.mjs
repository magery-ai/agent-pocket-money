import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError } from '../shared/errors.mjs';

/**
 * The only files the installer writes. `uninstall` removes this same list, so
 * the copied skill never needs a directory walk or a `node_modules` (R34, §4).
 */
export const SKILL_FILES = ['SKILL.md', 'references/exit-codes.md', 'references/security.md'];

/** @typedef {'claude' | 'openclaw' | 'codex'} Agent */
/**
 * @typedef {object} InstallOptions
 * @property {string} agent
 * @property {string} [packageRoot] packaged skill directory
 * @property {string} [home] user home; defaults to `os.homedir()`
 * @property {Record<string, string | undefined>} [env] defaults to `process.env`
 */
/** @typedef {{ paths: string[], next: string }} InstallResult */

const DEFAULT_PACKAGE_ROOT = fileURLToPath(
  new URL('../../skills/agent-pocket-money/', import.meta.url),
);
const NEXT = 'agent-pocket-money create';

/**
 * Resolve the skills root for one agent (§3, §4). Only `claude`, `openclaw` and
 * `codex` are accepted; an empty environment value counts as unset.
 *
 * @param {string} agent
 * @param {string} [home]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string}
 */
export function skillsRoot(agent, home = homedir(), env = process.env) {
  if (agent === 'claude') return join(home, '.claude', 'skills');
  if (agent === 'openclaw') {
    return env.OPENCLAW_STATE_DIR === undefined || env.OPENCLAW_STATE_DIR === ''
      ? join(home, '.openclaw', 'skills')
      : join(env.OPENCLAW_STATE_DIR, 'skills');
  }
  if (agent === 'codex') {
    return env.CODEX_HOME === undefined || env.CODEX_HOME === ''
      ? join(home, '.codex', 'skills')
      : join(env.CODEX_HOME, 'skills');
  }
  throw new UsageError(
    'usage',
    `usage: unknown agent "${agent}"; expected claude, openclaw or codex`,
    { agent },
  );
}

/**
 * The skill's own directory inside an agent's skills root.
 *
 * @param {InstallOptions} options
 * @returns {string}
 */
export function skillTarget({ agent, home, env }) {
  return join(skillsRoot(agent, home, env), 'agent-pocket-money');
}

/**
 * Copy exactly `SKILL_FILES` into the agent's skills root, parents included.
 * Files are `0644`; an existing install is overwritten in place, so the
 * command is idempotent. No backup, no prompt, no recursion (§4, §8).
 *
 * @param {InstallOptions} options
 * @returns {InstallResult}
 */
export function installSkill(options) {
  const { agent, packageRoot = DEFAULT_PACKAGE_ROOT } = options;
  const target = skillTarget(options);
  const paths = SKILL_FILES.map((file) => join(target, file));
  paths.forEach((path, index) => {
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(join(packageRoot, SKILL_FILES[index]), path);
    chmodSync(path, 0o644);
  });
  return { paths, next: NEXT };
}
