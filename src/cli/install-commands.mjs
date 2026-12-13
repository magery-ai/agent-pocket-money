import { installSkill } from '../ops/install.mjs';
import { uninstallSkill } from '../ops/uninstall.mjs';
import { UsageError } from '../shared/errors.mjs';
import { renderInstallHuman, renderUninstallHuman } from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/**
 * @typedef {object} Context
 * @property {string} [userHome] injectable user home for tests; the state home
 * is deliberately not used here because installs live under the user's home
 * @property {Record<string, string | undefined>} env
 */
/** @typedef {(text: string) => void} Sink */

/**
 * `install` and `uninstall` grouped so `dispatch` stays thin. Both touch only
 * the agent skills root and never the wallet state (§8, §8.1).
 *
 * @param {'install' | 'uninstall'} command
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {number}
 */
export function runInstall(command, parsed, context, stdout) {
  const agent = requireAgent(parsed, command);
  const options = { agent, home: context.userHome, env: context.env };
  if (command === 'install') {
    stdout(renderInstallHuman(agent, installSkill(options)));
  } else {
    stdout(renderUninstallHuman(uninstallSkill(options)));
  }
  return 0;
}

/**
 * @param {Parsed} parsed
 * @param {'install' | 'uninstall'} command
 * @returns {string}
 */
function requireAgent(parsed, command) {
  if (parsed.positionals.length > 0) {
    throw new UsageError('usage', `usage: ${command} takes no positional arguments`, {
      positionals: parsed.positionals,
    });
  }
  const { agent } = parsed.flags;
  if (agent === undefined || agent === '') {
    throw new UsageError(
      'usage',
      `usage: ${command} requires --agent <claude|openclaw|codex>`,
      { flag: 'agent' },
    );
  }
  return agent;
}
