import { exportKey } from '../ops/export.mjs';
import { revoke } from '../ops/revoke.mjs';
import { validateExportArgs, validateRevokeArgs } from './args.mjs';
import {
  renderExportHuman,
  renderExportJson,
  renderRevokeHuman,
  renderRevokeJson,
} from './render.mjs';

/** @typedef {import('./args.mjs').Parsed} Parsed */
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {(text: string) => void} Sink */
/** @typedef {{ home: string, adapters: Adapters, adaptersFor: (cluster: Cluster) => Adapters, cluster: Cluster, now: Date }} Context */

/**
 * The commands that change state without a send, kept out of `dispatch` so its switch
 * stays thin (§8.1). `revoke` appends one `revoked` resolution row per open payment to
 * a payee; `export` copies one key file to a path the human chooses. Neither signs, and
 * neither broadcasts.
 *
 * @param {'revoke' | 'export'} command
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
export async function runWrite(command, parsed, context, stdout) {
  if (command === 'revoke') return runRevoke(parsed, context, stdout);
  return runExport(parsed, context, stdout);
}

/**
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
async function runRevoke(parsed, context, stdout) {
  const { address, network } = validateRevokeArgs(parsed);
  const view = await revoke({
    home: context.home,
    adapters: context.adapters,
    cluster: context.cluster,
    now: context.now,
    address,
    ...(network === undefined ? {} : { network }),
  });
  stdout(parsed.flags.json ? `${JSON.stringify(renderRevokeJson(view))}\n` : renderRevokeHuman(view));
  return 0;
}

/**
 * @param {Parsed} parsed
 * @param {Context} context
 * @param {Sink} stdout
 * @returns {Promise<number>}
 */
async function runExport(parsed, context, stdout) {
  const { network, out } = validateExportArgs(parsed);
  const view = await exportKey({
    home: context.home,
    adapters: context.adapters,
    cluster: context.cluster,
    network,
    out,
  });
  stdout(parsed.flags.json ? `${JSON.stringify(renderExportJson(view))}\n` : renderExportHuman(view));
  return 0;
}
