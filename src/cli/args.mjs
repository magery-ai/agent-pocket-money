import { UsageError } from '../shared/errors.mjs';
import { assertFlagCluster } from './cluster-choice.mjs';
import { BOOLEAN_FLAGS, COMMAND_FLAGS, GLOBAL_FLAGS, VALUE_FLAGS } from './flags.mjs';

/** @typedef {import('./flags.mjs').Command} Command */
/** @typedef {import('./flags.mjs').Flags} Flags */
/** @typedef {{ command: Command | null, positionals: string[], flags: Flags }} Parsed */

export {
  assertNetwork,
  validateImportArgs,
  validateExportArgs,
  validatePayArgs,
  validateReceiveArgs,
  validateRevokeArgs,
  validateSendArgs,
  validateStatusArgs,
} from './validators.mjs';

/** @returns {Flags} */
function emptyFlags() {
  return {
    help: false, version: false, debug: false, json: false, unresolved: false, dryRun: false,
    allClusters: false, network: undefined, asset: undefined, to: undefined, amount: undefined,
    request: undefined, method: undefined, body: undefined, keyFile: undefined, out: undefined,
    agent: undefined, code: undefined, cluster: undefined,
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
    if (key === 'cluster') {
      try {
        flags.cluster = assertFlagCluster(value);
      } catch (error) {
        fail(/** @type {UsageError} */ (error));
      }
    } else {
      flags[key] = value;
    }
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
