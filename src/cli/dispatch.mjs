import { createWallet } from '../ops/create.mjs';
import { importKey } from '../ops/import.mjs';
import { showReceive } from '../ops/receive.mjs';
import { send } from '../ops/send.mjs';
import { defaultAdapters } from '../net/index.mjs';
import { resolveHome } from '../shared/paths.mjs';
import { UsageError } from '../shared/errors.mjs';
import { parseArgs, validateImportArgs, validateReceiveArgs, validateSendArgs } from './args.mjs';
import { reportError } from './fail.mjs';
import { HELP, packageVersion } from './help.mjs';
import { runApproval } from './approval-commands.mjs';
import { runInstall } from './install-commands.mjs';
import { runRead } from './read-commands.mjs';
import { renderCreateHuman, renderImportHuman, renderReceiveHuman, renderSendHuman, renderSendJson } from './render.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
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
/** @typedef {{ home: string, userHome: string | undefined, env: Record<string, string | undefined>, adapters: Adapters, now: Date, stdin: Stdin }} Context */

/**
 * Runs one command and resolves to the process exit code. Errors are mapped
 * here so the binary only has to call `process.exit` (design §8, §12).
 *
 * @param {string[]} argv arguments after the binary name
 * @param {Io} [io] output sinks and injectable dependencies for tests
 * @returns {Promise<number>}
 */
export async function dispatch(argv, io = {}) {
  const stdout = io.stdout ?? ((text) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text) => process.stderr.write(text));
  const stdin = io.stdin ?? process.stdin;
  /** @type {ReturnType<typeof parseArgs> | undefined} */
  let parsed;
  try {
    parsed = parseArgs(argv);
    /** @type {Context} */
    const context = {
      home: io.home ?? resolveHome(),
      userHome: io.userHome,
      env: io.env ?? process.env,
      adapters: io.adapters ?? defaultAdapters,
      now: io.now ?? new Date(),
      stdin,
    };
    return await run(parsed, context, stdout);
  } catch (error) {
    return reportError(error, parsed, stdout, stderr);
  }
}

/**
 * @param {ReturnType<typeof parseArgs>} parsed
 * @param {Context} context
 * @param {(text: string) => void} stdout
 * @returns {Promise<number>}
 */
async function run(parsed, context, stdout) {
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
    throw new UsageError('usage', `usage: ${command} takes no positional arguments`, {
      positionals: parsed.positionals,
    });
  }

  switch (command) {
    case 'create': {
      stdout(renderCreateHuman(await createWallet(context)));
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
    case 'send': {
      const args = validateSendArgs(parsed);
      if (args.kind === 'request') {
        const result = await send({
          home: context.home,
          adapters: context.adapters,
          now: context.now,
          request: args.id,
          network: args.network,
        });
        stdout(flags.json ? `${JSON.stringify(renderSendJson(result))}\n` : renderSendHuman(result));
        return 0;
      }
      const result = await send({
        home: context.home,
        adapters: context.adapters,
        now: context.now,
        network: args.network,
        asset: args.asset,
        to: args.to,
        amount: args.amount,
      });
      stdout(flags.json ? `${JSON.stringify(renderSendJson(result))}\n` : renderSendHuman(result));
      return 0;
    }
    case 'approve':
    case 'cancel':
    case 'pending':
      return runApproval(command, parsed, context, stdout);
    case 'install':
    case 'uninstall':
      return runInstall(command, parsed, context, stdout);
    default:
      throw new UsageError(
        'usage',
        `usage: unknown command: ${command}; run --help for usage`,
        { command },
      );
  }
}

