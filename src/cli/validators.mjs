import { UsageError } from '../shared/errors.mjs';

/** @typedef {'solana' | 'base'} Network */
/** @typedef {'network' | 'asset' | 'to' | 'amount' | 'request' | 'keyFile' | 'agent'} ValueKey */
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
 */
/** @typedef {{ command: string | null, positionals: string[], flags: Flags }} Parsed */
/** @typedef {{ kind: 'plain', network: string, asset: string, to: string, amount: string, dryRun?: boolean } | { kind: 'request', id: string, network?: string }} SendArgs */

/**
 * Plain send needs all four terms; `--request` takes its terms from the pending
 * file and refuses `--asset`, `--to` and `--amount` rather than ignoring them.
 *
 * @param {Parsed} parsed
 * @returns {SendArgs}
 */
export function validateSendArgs(parsed) {
  noPositionals(parsed, 'send');
  const { flags } = parsed;
  if (flags.request !== undefined) {
    if (flags.dryRun === true) {
      throw new UsageError('usage', 'usage: send --request does not accept --dry-run', { flag: 'dry-run' });
    }
    for (const key of /** @type {const} */ (['asset', 'to', 'amount'])) {
      if (flags[key] !== undefined) {
        throw new UsageError('usage', `usage: send --request does not accept --${key}`, { flag: key });
      }
    }
    const network = flags.network === undefined ? undefined : assertNetwork(flags.network);
    return { kind: 'request', id: flags.request, ...(network === undefined ? {} : { network }) };
  }

  const missing = (/** @type {ValueKey[]} */ (['network', 'asset', 'to', 'amount']))
    .filter((key) => flags[key] === undefined);
  if (missing.length > 0) {
    throw new UsageError(
      'usage',
      `usage: send requires ${missing.map((key) => `--${key}`).join(', ')}`,
      { missing },
    );
  }
  return {
    kind: 'plain',
    network: assertNetwork(/** @type {string} */ (flags.network)),
    asset: /** @type {string} */ (flags.asset),
    to: /** @type {string} */ (flags.to),
    amount: /** @type {string} */ (flags.amount),
    ...(flags.dryRun === true ? { dryRun: true } : {}),
  };
}

/**
 * @param {Parsed} parsed
 * @returns {{ network: Network }}
 */
export function validateReceiveArgs(parsed) {
  noPositionals(parsed, 'receive');
  if (parsed.flags.network === undefined) {
    throw new UsageError('usage', 'usage: receive requires --network', { flag: 'network' });
  }
  return { network: assertNetwork(parsed.flags.network) };
}

/**
 * @param {Parsed} parsed
 * @returns {{ network: Network, keyFile: string }}
 */
export function validateImportArgs(parsed) {
  noPositionals(parsed, 'import');
  const missing = (/** @type {const} */ (['network', 'keyFile']))
    .filter((key) => parsed.flags[key] === undefined);
  if (missing.length > 0) {
    throw new UsageError(
      'usage',
      `usage: import requires ${missing.map((key) => (key === 'keyFile' ? '--key-file' : '--network')).join(', ')}`,
      { missing },
    );
  }
  return {
    network: assertNetwork(/** @type {string} */ (parsed.flags.network)),
    keyFile: /** @type {string} */ (parsed.flags.keyFile),
  };
}

/**
 * A status hash is enough when the ledger already records its network; without
 * that record `--network` is required (Task 19 supplies `recordedNetwork`).
 *
 * @param {Parsed} parsed
 * @param {string | null | undefined} recordedNetwork
 * @returns {{ hash: string, network: Network }}
 */
export function validateStatusArgs(parsed, recordedNetwork) {
  if (parsed.positionals.length !== 1) {
    throw new UsageError('usage', 'usage: status takes exactly one transaction hash', {
      count: parsed.positionals.length,
    });
  }
  const hash = /** @type {string} */ (parsed.positionals[0]);
  if (parsed.flags.network !== undefined) {
    return { hash, network: assertNetwork(parsed.flags.network) };
  }
  if (recordedNetwork === 'solana' || recordedNetwork === 'base') return { hash, network: recordedNetwork };
  throw new UsageError(
    'usage',
    'usage: status needs --network when the hash is not in the ledger',
    { hash },
  );
}

/**
 * @param {string} network
 * @returns {Network}
 */
export function assertNetwork(network) {
  if (network === 'solana' || network === 'base') return network;
  throw new UsageError(
    'usage',
    `usage: unknown network "${network}"; expected solana or base`,
    { network },
  );
}

/**
 * @param {Parsed} parsed
 * @param {string} command
 * @returns {void}
 */
function noPositionals(parsed, command) {
  if (parsed.positionals.length > 0) {
    throw new UsageError('usage', `usage: ${command} takes no positional arguments`, {
      positionals: parsed.positionals,
    });
  }
}
