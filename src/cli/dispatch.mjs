import { createWallet } from '../ops/create.mjs';
import { importKey } from '../ops/import.mjs';
import { showReceive } from '../ops/receive.mjs';
import { recordedCluster } from '../ops/status.mjs';
import { DEFAULT_CLUSTER } from '../net/cluster.mjs';
import { adaptersFor } from '../net/index.mjs';
import { resolveHome } from '../shared/paths.mjs';
import { UsageError } from '../shared/errors.mjs';
import { parseArgs, validateImportArgs, validateReceiveArgs } from './args.mjs';
import { activeCluster, activeClusterOrDefault, assertFlagCluster } from './cluster-choice.mjs';
import { confirmMainnet } from './mainnet-confirm.mjs';
import { reportError } from './fail.mjs';
import { HELP, packageVersion } from './help.mjs';
import { runApproval } from './approval-commands.mjs';
import { runInstall } from './install-commands.mjs';
import { runRead } from './read-commands.mjs';
import { runSend } from './send-command.mjs';
import { runWrite } from './write-commands.mjs';
import { renderCreateHuman, renderImportHuman, renderReceiveHuman } from './render.mjs';
/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('node:stream').Readable & { isTTY?: boolean }} Stdin */
/**
 * @typedef {object} Io
 * @property {(text: string) => void} [stdout]
 * @property {(text: string) => void} [stderr]
 * @property {Stdin} [stdin] injectable terminal input for tests and `approve`
 * @property {string} [home] injectable state home for tests
 * @property {string} [userHome] injectable user home for `install`/`uninstall`
 * @property {Record<string, string | undefined>} [env] injectable skill-root env
 * @property {Adapters} [adapters] injectable chain adapters for tests
 * @property {Date} [now] injectable clock for deterministic reads
 */
/** @typedef {{ home: string, userHome: string | undefined, env: Record<string, string | undefined>, adapters: Adapters, adaptersFor: (cluster: Cluster) => Adapters, cluster: Cluster, now: Date, stdin: Stdin }} Context */
/**
 * Run one command and resolve to the process exit code (§8, §12).
 *
 * @param {string[]} argv arguments after the binary name
 * @param {Io} [io] output sinks and injectable dependencies for tests
 * @returns {Promise<number>}
 */
export async function dispatch(argv, io = {}) {
  const stdout = io.stdout ?? ((text) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text) => process.stderr.write(text));
  /** @type {ReturnType<typeof parseArgs> | undefined} */
  let parsed;
  try {
    parsed = parseArgs(argv);
    return await run(parsed, io, stdout);
  } catch (error) {
    return reportError(error, parsed, stdout, stderr);
  }
}
/**
 * @param {ReturnType<typeof parseArgs>} parsed
 * @param {Io} io
 * @param {(text: string) => void} stdout
 * @returns {Promise<number>}
 */
async function run(parsed, io, stdout) {
  const { command, flags } = parsed;
  if (flags.version) {
    stdout(`${packageVersion()}\n`);
    return 0;
  }
  if (flags.help) {
    stdout(HELP);
    return 0;
  }
  if (command === null) {
    throw new UsageError('usage', 'usage: no command given; run --help for usage');
  }
  if ((command === 'create' || command === 'balance' || command === 'policy' || command === 'history') && parsed.positionals.length > 0) {
    throw new UsageError('usage', `usage: ${command} takes no positional arguments`, { positionals: parsed.positionals });
  }
  if ((command === 'approve' || command === 'cancel') && parsed.positionals.length !== 1) {
    throw new UsageError('usage', `usage: ${command} takes exactly one request id`, { count: parsed.positionals.length });
  }
  if (command === 'pending' && parsed.positionals.length > 0) {
    throw new UsageError('usage', 'usage: pending takes no positional arguments', { positionals: parsed.positionals });
  }
  const context = buildContext(io, parsed);
  switch (command) {
    case 'create': {
      stdout(renderCreateHuman(await createWallet({
        ...context,
        confirmMainnet: () => confirmMainnet({ stdin: context.stdin, stdout }),
      })));
      return 0;
    }
    case 'import': {
      const { network, keyFile } = validateImportArgs(parsed);
      stdout(renderImportHuman(await importKey({ ...context, network, keyFile })));
      return 0;
    }
    case 'receive': {
      const { network } = validateReceiveArgs(parsed);
      stdout(renderReceiveHuman(showReceive({ ...context, network })));
      return 0;
    }
    case 'balance':
    case 'policy':
    case 'history':
    case 'status':
      return runRead(command, parsed, context, stdout);
    case 'send':
      return runSend(parsed, context, stdout);
    case 'approve':
    case 'cancel':
    case 'pending':
      return runApproval(command, parsed, context, stdout);
    case 'install':
    case 'uninstall':
      return runInstall(command, parsed, context, stdout);
    case 'revoke':
    case 'export':
      return runWrite(command, parsed, context, stdout);
    default:
      throw new UsageError('usage', `usage: unknown command: ${command}; run --help for usage`, { command });
  }
}
/** @param {Io} io @param {ReturnType<typeof parseArgs>} parsed @returns {Context} */
function buildContext(io, parsed) {
  const home = io.home ?? resolveHome();
  const cluster = chooseCluster(home, parsed);
  const adapters = io.adapters ?? adaptersFor(cluster);
  return {
    home, userHome: io.userHome, env: io.env ?? process.env, adapters,
    adaptersFor: (cluster) => io.adapters ?? adaptersFor(cluster), cluster,
    now: io.now ?? new Date(), stdin: io.stdin ?? process.stdin,
  };
}
/** @param {string} home @param {ReturnType<typeof parseArgs>} parsed @returns {Cluster} */
function chooseCluster(home, parsed) {
  const { command, flags } = parsed;
  const requested = assertFlagCluster(flags.cluster);
  if (command === 'create') return requested ?? DEFAULT_CLUSTER;
  if (command === 'status') return statusCluster(home, parsed, requested);
  if (command !== null && ['balance', 'policy', 'send', 'approve', 'revoke'].includes(command)) return activeCluster({ home, requested });
  if (command !== null && ['import', 'export', 'receive', 'history'].includes(command)) return activeClusterOrDefault({ home, requested });
  return DEFAULT_CLUSTER;
}
/** @param {string} home @param {ReturnType<typeof parseArgs>} parsed @param {unknown} requested @returns {Cluster} */
function statusCluster(home, parsed, requested) {
  if (parsed.positionals.length !== 1) return DEFAULT_CLUSTER;
  const recorded = recordedCluster(home, parsed.positionals[0]);
  return recorded !== null ? recorded.cluster : activeClusterOrDefault({ home, requested });
}
