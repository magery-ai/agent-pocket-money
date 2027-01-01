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
 * @property {string} [url]
 * @property {string} [method]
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
    ...(view.url === undefined ? [] : [`pay:     ${view.method} ${view.url}`]),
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
 * The one thing an agent does next. The kind decides the command, because the approval
 * was given to exactly one of them and running the other spends it.
 *
 * @param {{ id: string, kind?: 'send' | 'x402' }} result
 * @returns {string}
 */
export function renderApproveDone(result) {
  const command = result.kind === 'x402' ? 'pay' : 'send';
  return [
    `approved ${result.id}`,
    `next: agent-pocket-money ${command} --request ${result.id}`,
    '',
  ].join('\n');
}
