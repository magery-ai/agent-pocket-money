/** @typedef {'create' | 'import' | 'export' | 'balance' | 'receive' | 'send' | 'pay' | 'approve' | 'cancel' | 'pending' | 'policy' | 'revoke' | 'history' | 'status' | 'install' | 'uninstall'} Command */
/** @typedef {'network' | 'asset' | 'to' | 'amount' | 'request' | 'method' | 'body' | 'keyFile' | 'out' | 'agent' | 'code' | 'cluster'} ValueKey */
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
 * @property {string | undefined} method
 * @property {string | undefined} body
 * @property {string | undefined} keyFile
 * @property {string | undefined} out
 * @property {string | undefined} agent
 * @property {string | undefined} code
 * @property {string | undefined} cluster
 * @property {boolean} allClusters
 */

/** Global flags are recognized only before the command token (ruling R4). */
/** @type {Record<string, 'help' | 'version' | 'debug'>} */
export const GLOBAL_FLAGS = {
  '--help': 'help', '-h': 'help', '--version': 'version', '-V': 'version', '--debug': 'debug',
};

/** @type {Record<string, ValueKey>} */
export const VALUE_FLAGS = {
  '--network': 'network', '--asset': 'asset', '--to': 'to', '--amount': 'amount',
  '--request': 'request', '--method': 'method', '--body': 'body', '--key-file': 'keyFile',
  '--out': 'out', '--agent': 'agent', '--code': 'code', '--cluster': 'cluster',
};

/** @type {Record<string, 'json' | 'unresolved' | 'dryRun' | 'allClusters'>} */
export const BOOLEAN_FLAGS = {
  '--json': 'json', '--unresolved': 'unresolved', '--dry-run': 'dryRun',
  '--all-clusters': 'allClusters',
};

/** The per-command allow-list also gates `--json` to the §8.1 result commands. */
/** @type {Record<Command, string[]>} */
export const COMMAND_FLAGS = {
  create: ['--cluster'],
  import: ['--network', '--key-file', '--cluster'],
  export: ['--network', '--out', '--json', '--cluster'],
  balance: ['--network', '--json', '--cluster'],
  receive: ['--network', '--cluster'],
  send: ['--network', '--asset', '--to', '--amount', '--request', '--dry-run', '--json', '--cluster'],
  pay: ['--request', '--method', '--body', '--json', '--cluster'],
  approve: ['--code'],
  cancel: ['--json'],
  pending: ['--json'],
  policy: ['--json', '--cluster'],
  revoke: ['--network', '--json', '--cluster'],
  history: ['--network', '--asset', '--unresolved', '--json', '--cluster', '--all-clusters'],
  status: ['--network', '--json', '--cluster'],
  install: ['--agent'],
  uninstall: ['--agent'],
};
