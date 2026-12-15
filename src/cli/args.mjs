import { UsageError } from '../shared/errors.mjs';

/** @typedef {'create' | 'import' | 'balance' | 'receive' | 'send' | 'approve' | 'cancel' | 'pending' | 'policy' | 'history' | 'status' | 'install' | 'uninstall'} Command */
/** @typedef {'network' | 'asset' | 'to' | 'amount' | 'request' | 'keyFile' | 'agent' | 'code'} ValueKey */
/**
 * @typedef {object} Flags
 * @property {boolean} help
 * @property {boolean} version
 * @property {boolean} debug
 * @property {boolean} json
 * @property {boolean} unresolved
 * @property {boolean} dryRun
 * @property {string | undefined} network
 * @property {string | undefined} asset
 * @property {string | undefined} to
 * @property {string | undefined} amount
 * @property {string | undefined} request
 * @property {string | undefined} keyFile
 * @property {string | undefined} agent
 * @property {string | undefined} code
 */
/** @typedef {{ command: Command | null, positionals: string[], flags: Flags }} Parsed */
/** Global flags are recognized only before the command token (ruling R4). */
/** @type {Record<string, 'help' | 'version' | 'debug'>} */
const GLOBAL_FLAGS = {
  '--help': 'help', '-h': 'help', '--version': 'version', '-V': 'version', '--debug': 'debug',
};

/** @type {Record<string, ValueKey>} */
const VALUE_FLAGS = {
  '--network': 'network', '--asset': 'asset', '--to': 'to', '--amount': 'amount',
  '--request': 'request', '--key-file': 'keyFile', '--agent': 'agent', '--code': 'code',
};

/** @type {Record<string, 'json' | 'unresolved' | 'dryRun'>} */
const BOOLEAN_FLAGS = { '--json': 'json', '--unresolved': 'unresolved', '--dry-run': 'dryRun' };

/** The per-command allow-list also gates `--json` to the seven §8.1 commands. */
/** @type {Record<Command, string[]>} */
const COMMAND_FLAGS = {
  create: [],
  import: ['--network', '--key-file'],
  balance: ['--network', '--json'],
  receive: ['--network'],
  send: ['--network', '--asset', '--to', '--amount', '--request', '--dry-run', '--json'],
  approve: ['--code'],
  cancel: ['--json'],
  pending: ['--json'],
  policy: ['--json'],
  history: ['--network', '--asset', '--unresolved', '--json'],
  status: ['--network', '--json'],
  install: ['--agent'],
  uninstall: ['--agent'],
};

export {
  assertNetwork,
  validateImportArgs,
  validateReceiveArgs,
  validateSendArgs,
  validateStatusArgs,
} from './validators.mjs';

/** @returns {Flags} */
function emptyFlags() {
  return {
    help: false, version: false, debug: false, json: false, unresolved: false, dryRun: false,
    network: undefined, asset: undefined, to: undefined, amount: undefined,
    request: undefined, keyFile: undefined, agent: undefined, code: undefined,
  };
}

/**
 * Split argv into the command, its positionals, and flags. Only the named
 * global flags may precede the command; every other flag must follow it and be
 * allowed for that command (§8.1). Unknown flags and commands are usage errors.
 *
 * @param {string[]} argv
 * @returns {Parsed}
 */
export function parseArgs(argv) {
  const flags = emptyFlags();
  /** @type {Command | null} */
  let command = null;
  /** @type {string[]} */
  const positionals = [];
  /**
   * Keep the best-effort parse state on the error, outside `detail`, so
   * `dispatch` can still honour `--json` and `--debug` after a parse failure.
   *
   * @param {UsageError} error
   * @returns {never}
   */
  const fail = (error) => {
    const target = /** @type {UsageError & { partial?: Parsed, jsonAllowed?: boolean }} */ (error);
    target.partial = { command, positionals, flags };
    target.jsonAllowed = command !== null && COMMAND_FLAGS[command].includes('--json');
    throw error;
  };
  let index = 0;
  while (index < argv.length) {
    const token = argv[index];
    if (!token.startsWith('-')) {
      if (!isCommand(token)) fail(unknownCommand(token));
      command = /** @type {Command} */ (token);
      index += 1;
      break;
    }
    const global = GLOBAL_FLAGS[token];
    if (global === undefined) fail(new UsageError('usage', `usage: unknown global flag ${token}`, { flag: token }));
    flags[global] = true;
    index += 1;
  }

  while (index < argv.length) {
    const token = argv[index];
    index += 1;
    if (!token.startsWith('-')) {
      positionals.push(token);
      continue;
    }
    if (command === null || !COMMAND_FLAGS[command].includes(token)) {
      fail(new UsageError('usage', `usage: unknown flag ${token} for ${command ?? 'this command'}`, { flag: token, command }));
    }
    const boolean = BOOLEAN_FLAGS[token];
    if (boolean !== undefined) {
      flags[boolean] = true;
      continue;
    }
    const key = VALUE_FLAGS[token];
    const value = argv[index];
    if (value === undefined || value.startsWith('--')) {
      fail(new UsageError('usage', `usage: flag ${token} needs a value`, { flag: token }));
    }
    flags[key] = value;
    index += 1;
  }

  return { command, positionals, flags };
}

/** @param {string} token @returns {token is Command} */
function isCommand(token) {
  return Object.hasOwn(COMMAND_FLAGS, token);
}

/** @param {string} command @returns {UsageError} */
function unknownCommand(command) {
  return new UsageError('usage', `usage: unknown command: ${command}; run --help for usage`, { command });
}
