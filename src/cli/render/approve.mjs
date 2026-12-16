import { clusterLabel, padAmount } from './format.mjs';

/**
 * @typedef {object} ApproveView
 * @property {string} id
 * @property {string} cluster
 * @property {string} network
 * @property {string} asset
 * @property {string} to
 * @property {string} amount
 * @property {string} remainingToday
 * @property {string} expiresAt
 * @property {string[]} [notes]
 */

/**
 * Everything `approve` prints before it reads the typed amount. Reading stdin
 * and prompting stay in `cli/prompt.mjs`; this block ends with a blank line so
 * the prompt starts cleanly.
 *
 * @param {ApproveView} view
 * @returns {string}
 */
export function renderApprovePrompt(view) {
  const lines = [
    `request: ${view.id}`,
    `cluster: ${view.cluster}`,
    `network: ${view.network} (${clusterLabel(view.cluster, view.network)})`,
    `asset:   ${view.asset}`,
    `to:      ${view.to}`,
    `amount:  ${view.amount}`,
    `remaining today: ${padAmount(view.remainingToday)} ${view.asset}`,
  ];
  const notes = view.notes ?? [];
  lines.push(...notes);
  if (notes.length > 0) lines.push('(the note is informational; approve resolves nothing)');
  lines.push(`expires: ${view.expiresAt}`);
  return `${lines.join('\n')}\n\n`;
}

/**
 * @param {{ id: string }} result
 * @returns {string}
 */
export function renderApproveDone(result) {
  return [
    `approved ${result.id}`,
    `next: agent-pocket-money send --request ${result.id}`,
    '',
  ].join('\n');
}
