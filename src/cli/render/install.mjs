import { SKILL_FILES } from '../../ops/install.mjs';

/** @typedef {{ paths: string[], next: string }} InstallView */
/** @typedef {{ removed: string[] }} UninstallView */

/**
 * The §8.1 install block: one line per written file, then the next command.
 * `paths` follows `SKILL_FILES` order, so the first file is always the skill.
 *
 * @param {string} agent
 * @param {InstallView} view
 * @returns {string}
 */
export function renderInstallHuman(agent, view) {
  const lines = [`installed: ${agent}`];
  view.paths.forEach((path, index) => {
    const label = SKILL_FILES[index] === 'SKILL.md' ? 'skill' : 'reference';
    lines.push(`${`${label}:`.padEnd(11)}${path}`);
  });
  lines.push(`next:      ${view.next}`);
  return `${lines.join('\n')}\n`;
}

/**
 * One `removed:` line per file actually deleted, or `nothing to remove`.
 *
 * @param {UninstallView} view
 * @returns {string}
 */
export function renderUninstallHuman(view) {
  if (view.removed.length === 0) return 'nothing to remove\n';
  return `${view.removed.map((path) => `removed: ${path}`).join('\n')}\n`;
}
