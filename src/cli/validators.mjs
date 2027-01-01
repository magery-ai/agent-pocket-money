import { UsageError } from '../shared/errors.mjs';
import { validatePayArgs } from './validate-pay.mjs';
import { assertNetwork, validateStatusArgs } from './validate-status.mjs';

/** @typedef {'solana' | 'base'} Network */
/** @typedef {import('./flags.mjs').ValueKey} ValueKey */
/** @typedef {import('./flags.mjs').Flags} Flags */
/** @typedef {{ command: string | null, positionals: string[], flags: Flags }} Parsed */
/** @typedef {{ kind: 'plain', network: string, asset: string, to: string, amount: string, dryRun?: boolean } | { kind: 'request', id: string, network?: string }} SendArgs */

export { assertNetwork, validateStatusArgs, validatePayArgs };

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
 * `export` needs both a network and a destination; the destination is a path, never
 * key material, and the op refuses one that exists or sits inside the state home.
 *
 * @param {Parsed} parsed
 * @returns {{ network: Network, out: string }}
 */
export function validateExportArgs(parsed) {
  noPositionals(parsed, 'export');
  const missing = (/** @type {const} */ (['network', 'out']))
    .filter((key) => parsed.flags[key] === undefined);
  if (missing.length > 0) {
    throw new UsageError(
      'usage',
      `usage: export requires ${missing.map((key) => `--${key}`).join(', ')}`,
      { missing },
    );
  }
  return {
    network: assertNetwork(/** @type {string} */ (parsed.flags.network)),
    out: /** @type {string} */ (parsed.flags.out),
  };
}

/**
 * `revoke` takes exactly one positional address; `--network` is optional and, when
 * present, limits the match to that network. The positional count is checked here
 * rather than in `dispatch`, which is at its line ceiling and whose one-positional
 * arm speaks of request ids.
 *
 * @param {Parsed} parsed
 * @returns {{ address: string, network?: Network }}
 */
export function validateRevokeArgs(parsed) {
  if (parsed.positionals.length !== 1) {
    throw new UsageError('usage', 'usage: revoke takes exactly one address', {
      count: parsed.positionals.length,
    });
  }
  const network = parsed.flags.network === undefined ? undefined : assertNetwork(parsed.flags.network);
  return { address: parsed.positionals[0], ...(network === undefined ? {} : { network }) };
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
