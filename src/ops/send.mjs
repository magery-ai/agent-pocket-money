import { loadPolicy } from '../policy/load.mjs';
import { ApprovalRequired, InternalError, UnknownOutcome, UsageError } from '../shared/errors.mjs';
import { autoSend } from './send-auto.mjs';
import { executeSend } from './send-execute.mjs';
import { requestSend } from './send-request.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('./send-match.mjs').ApprovalResult} ApprovalResult */
/** @typedef {import('./send-sign.mjs').SendResult} SendResult */

/**
 * The `send` wrapper (§11.1 mode separation). `request` routes to the approved
 * execution path. A plain send loads the policy and branches on `mode`:
 * `confirm` creates one approval request (exit `11` or a re-broadcast's exit
 * `5`), `auto` signs and broadcasts. `send --dry-run` is a separate read-only
 * quote in `send-dry-run.mjs` and never enters this path. `send` throws typed
 * errors; `cli/exit.mjs` stays the only code mapper and `dispatch` prints the
 * carried result.
 *
 * @param {{ home: string, adapters: Adapters, now?: Date, request?: string,
 *   network?: string, asset?: string, to?: string, amount?: string,
 *   cluster: Cluster }} args
 * @returns {Promise<(SendResult & { cluster: Cluster }) | never>}
 */
export async function send(args) {
  if (args.request !== undefined) {
    return executeSend({
      home: args.home,
      id: args.request,
      network: args.network,
      adapters: args.adapters,
      now: args.now,
      cluster: args.cluster,
    });
  }
  const { home, network, asset, to, amount, adapters, now, cluster } = args;
  if (network === undefined || asset === undefined || to === undefined || amount === undefined) {
    throw new UsageError(
      'usage',
      'usage: send requires --network, --asset, --to and --amount',
    );
  }
  const policy = loadPolicy(home);
  if (policy.mode === 'auto') {
    return autoSend({ home, network, asset, to, amount, adapters, now, cluster });
  }
  /** @type {ApprovalResult} */
  const result = await requestSend({ home, network, asset, to, amount, adapters, now, cluster });
  if (result.status === 're-broadcast') {
    throw new UnknownOutcome(
      'unknown-outcome',
      `unknown: re-broadcast of open send ${result.hash}; run: agent-pocket-money status ${result.hash}`,
      { hash: result.hash, result },
    );
  }
  const id = result.requestId;
  if (id === null) {
    throw new InternalError('internal', 'error: a request result has no request id', {
      status: result.status,
    });
  }
  throw new ApprovalRequired('approval-required', humanMessage(id, result.status), {
    id,
    result,
  });
}

/**
 * @param {string} id
 * @param {ApprovalResult['status']} status
 * @returns {string}
 */
function humanMessage(id, status) {
  if (status === 'already-approved') {
    return `approval-required: request ${id} is already approved; run: agent-pocket-money send --request ${id}`;
  }
  if (status === 'reused') {
    return `approval-required: existing request ${id} reused; run: agent-pocket-money approve ${id}`;
  }
  return `approval-required: request ${id} needs a human; run: agent-pocket-money approve ${id}`;
}
