import { showBalance } from '../ops/balance.mjs';
import { listHistory } from '../ops/history.mjs';
import { showPolicy } from '../ops/policy.mjs';
import { recordedNetwork, showStatus } from '../ops/status.mjs';
import { UsageError } from '../shared/errors.mjs';
import { assertNetwork, validateStatusArgs } from './args.mjs';
import {
  renderBalanceHuman,
  renderBalanceJson,
  renderHistoryHuman,
  renderHistoryJson,
  renderPolicyHuman,
  renderPolicyJson,
  renderStatusHuman,
  renderStatusJson,
} from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {(text: string) => void} Sink */
/** @typedef {{ home: string, adapters: Adapters, now: Date }} Context */

/**
 * The four read-only commands, kept out of `dispatch` so its switch stays thin
 * (§8.1). `balance`, `policy` and `history` write nothing and never resolve;
 * `status` asks the chain once and reports its answer with exit `0`/`9`/`5`.
 *
 * @param {'balance' | 'policy' | 'history' | 'status'} command
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
export async function runRead(command, parsed, context, stdout) {
  if (command === 'balance') return showBalances(parsed, context, stdout);
  if (command === 'policy') return showPolicies(parsed, context, stdout);
  if (command === 'history') return showHistory(parsed, context, stdout);
  return showStatusCommand(parsed, context, stdout);
}

/**
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
async function showBalances(parsed, context, stdout) {
  const { flags } = parsed;
  const network = flags.network === undefined ? undefined : assertNetwork(flags.network);
  const view = await showBalance(context);
  const shown = network === undefined
    ? view
    : { ...view, networks: view.networks.filter((item) => item.network === network) };
  stdout(flags.json ? `${JSON.stringify(renderBalanceJson(shown))}\n` : renderBalanceHuman(shown));
  return 0;
}

/**
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {number}
 */
function showPolicies(parsed, context, stdout) {
  const view = showPolicy(context);
  stdout(parsed.flags.json ? `${JSON.stringify(renderPolicyJson(view))}\n` : renderPolicyHuman(view));
  return 0;
}

/**
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {number}
 */
function showHistory(parsed, context, stdout) {
  const { flags } = parsed;
  const network = flags.network === undefined ? undefined : assertNetwork(flags.network);
  const view = listHistory({
    home: context.home,
    network,
    asset: flags.asset,
    unresolved: flags.unresolved,
    now: context.now,
  });
  stdout(flags.json ? `${JSON.stringify(renderHistoryJson(view))}\n` : renderHistoryHuman(view));
  return 0;
}

/**
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
async function showStatusCommand(parsed, context, stdout) {
  const { flags } = parsed;
  const hash = parsed.positionals.length === 1 ? parsed.positionals[0] : '';
  const recorded = hash === '' ? null : recordedNetwork(context.home, hash);
  const { hash: selected, network } = validateStatusArgs(parsed, recorded);
  if (flags.network !== undefined && recorded !== null && recorded !== network) {
    throw new UsageError(
      'usage',
      `usage: status ${selected} is recorded on ${recorded}, not ${network}`,
      { hash: selected, recordedNetwork: recorded, network },
    );
  }
  const view = await showStatus({
    home: context.home,
    hash: selected,
    network,
    adapters: context.adapters,
  });
  stdout(flags.json ? `${JSON.stringify(renderStatusJson(view))}\n` : renderStatusHuman(view));
  if (view.outcome === 'failed') return 9;
  if (view.outcome === 'unknown') return 5;
  return 0;
}
