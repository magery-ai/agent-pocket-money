import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArgs,
  validateImportArgs,
  validateExportArgs,
  validatePayArgs,
  validateReceiveArgs,
  validateRevokeArgs,
  validateSendArgs,
  validateStatusArgs,
} from '../../src/cli/args.mjs';
import { exitCodeFor } from '../../src/cli/exit.mjs';
import { UsageError } from '../../src/shared/errors.mjs';

/**
 * Assert a callback throws a UsageError that maps to exit code 2.
 *
 * @param {() => unknown} callback
 * @returns {void}
 */
function assertUsage(callback) {
  assert.throws(callback, (error) => {
    assert.ok(error instanceof UsageError);
    assert.equal(exitCodeFor(error), 2);
    assert.match(error.message, /^usage: /);
    return true;
  });
}

test('parseArgs splits a plain send into a command, flags and no positionals', () => {
  const parsed = parseArgs([
    'send', '--network', 'solana', '--asset', 'USDC', '--to', '9yP', '--amount', '1.25',
  ]);

  assert.equal(parsed.command, 'send');
  assert.deepEqual(parsed.positionals, []);
  assert.equal(parsed.flags.network, 'solana');
  assert.equal(parsed.flags.asset, 'USDC');
  assert.equal(parsed.flags.to, '9yP');
  assert.equal(parsed.flags.amount, '1.25');
  assert.equal(parsed.flags.json, false);
});

test('parseArgs accepts boolean --json and --unresolved', () => {
  const parsed = parseArgs(['history', '--unresolved', '--json']);

  assert.equal(parsed.command, 'history');
  assert.equal(parsed.flags.unresolved, true);
  assert.equal(parsed.flags.json, true);
});

test('global flags are recognized only before the command token', () => {
  assert.equal(parseArgs(['--version']).flags.version, true);
  assert.equal(parseArgs(['-V']).flags.version, true);
  assert.equal(parseArgs(['--help']).flags.help, true);
  assert.equal(parseArgs(['-h']).flags.help, true);
  assert.equal(parseArgs(['--debug', 'balance']).flags.debug, true);

  assertUsage(() => parseArgs(['send', '--version']));
  assertUsage(() => parseArgs(['send', '--help']));
  assertUsage(() => parseArgs(['balance', '--debug']));
  assertUsage(() => parseArgs(['--json', 'balance']));
});

test('parseArgs accepts positionals and keeps flags anywhere after the command', () => {
  const parsed = parseArgs(['status', '5abc', '--network', 'base', '--json']);

  assert.equal(parsed.command, 'status');
  assert.deepEqual(parsed.positionals, ['5abc']);
  assert.equal(parsed.flags.network, 'base');
  assert.equal(parsed.flags.json, true);
});

test('parseArgs refuses unknown flags, unknown commands, and missing values', () => {
  assertUsage(() => parseArgs(['balance', '--bogus']));
  assertUsage(() => parseArgs(['frobnicate']));
  assertUsage(() => parseArgs(['send', '--to']));
  assertUsage(() => parseArgs(['send', '--to', '--json']));
});

test('a parse failure carries best-effort state for error reporting', () => {
  assert.throws(() => parseArgs(['balance', '--json', '--bogus']), (error) => {
    const state = parseState(error);
    assert.equal(state.partial?.command, 'balance');
    assert.equal(state.partial?.flags.json, true);
    assert.equal(state.jsonAllowed, true);
    return true;
  });

  assert.throws(() => parseArgs(['balance', '--json', '--network']), (error) => {
    const state = parseState(error);
    assert.equal(state.partial?.flags.json, true);
    assert.equal(state.jsonAllowed, true);
    return true;
  });

  assert.throws(() => parseArgs(['create', '--json', '--bogus']), (error) => {
    const state = parseState(error);
    assert.equal(state.partial?.command, 'create');
    assert.equal(state.jsonAllowed, false);
    return true;
  });

  assert.throws(() => parseArgs(['--debug', 'frobnicate']), (error) => {
    const state = parseState(error);
    assert.equal(state.partial?.flags.debug, true);
    return true;
  });
});

/**
 * Read the partial parse state that `parseArgs` attaches to its failures.
 *
 * @param {unknown} error
 * @returns {{ partial?: { command: string | null, positionals: string[], flags: Record<string, unknown> }, jsonAllowed?: boolean }}
 */
function parseState(error) {
  return /** @type {{ partial?: { command: string | null, positionals: string[], flags: Record<string, unknown> }, jsonAllowed?: boolean }} */ (error);
}

test('--json is accepted only on the commands that offer it', () => {
  for (const command of ['balance', 'history', 'status', 'send', 'cancel', 'pending', 'policy']) {
    assert.equal(parseArgs([command, '--json']).flags.json, true, command);
  }
  for (const command of ['create', 'import', 'receive', 'approve', 'install', 'uninstall']) {
    assertUsage(() => parseArgs([command, '--json']));
  }
});

test('a plain send requires all four terms', () => {
  const complete = ['--network', 'solana', '--asset', 'USDC', '--to', '9yP', '--amount', '1.25'];

  for (let omitted = 0; omitted < complete.length; omitted += 2) {
    const argv = ['send', ...complete.filter((_, index) => index < omitted || index > omitted + 1)];
    assertUsage(() => validateSendArgs(parseArgs(argv)));
  }

  assert.deepEqual(validateSendArgs(parseArgs(['send', ...complete])), {
    kind: 'plain', network: 'solana', asset: 'USDC', to: '9yP', amount: '1.25',
  });
});

test('a plain send refuses an unknown network', () => {
  assertUsage(() => validateSendArgs(parseArgs([
    'send', '--network', 'polygon', '--asset', 'USDC', '--to', '9yP', '--amount', '1',
  ])));
});

test('send --request refuses repeated terms and accepts an optional network', () => {
  assertUsage(() => validateSendArgs(parseArgs([
    'send', '--request', '01J8Z', '--asset', 'USDC',
  ])));
  assertUsage(() => validateSendArgs(parseArgs([
    'send', '--request', '01J8Z', '--to', '0xabc',
  ])));
  assertUsage(() => validateSendArgs(parseArgs([
    'send', '--request', '01J8Z', '--amount', '1',
  ])));

  assert.deepEqual(validateSendArgs(parseArgs([
    'send', '--request', '01J8Z', '--network', 'base',
  ])), { kind: 'request', id: '01J8Z', network: 'base' });
  assert.deepEqual(validateSendArgs(parseArgs(['send', '--request', '01J8Z'])), {
    kind: 'request', id: '01J8Z',
  });
});

test('receive requires --network and rejects an unknown one', () => {
  assertUsage(() => validateReceiveArgs(parseArgs(['receive'])));
  assertUsage(() => validateReceiveArgs(parseArgs(['receive', '--network', 'polygon'])));
  assert.deepEqual(validateReceiveArgs(parseArgs(['receive', '--network', 'solana'])), {
    network: 'solana',
  });
});

test('import requires --network and --key-file', () => {
  assertUsage(() => validateImportArgs(parseArgs(['import', '--network', 'solana'])));
  assertUsage(() => validateImportArgs(parseArgs(['import', '--key-file', './key'])));
  assertUsage(() => validateImportArgs(parseArgs(['import'])));
  assert.deepEqual(
    validateImportArgs(parseArgs(['import', '--network', 'base', '--key-file', './key'])),
    { network: 'base', keyFile: './key' },
  );
});

test('status infers the network and cluster when the hash is already known', () => {
  const recorded = { network: /** @type {const} */ ('solana'), cluster: /** @type {const} */ ('testnet') };
  assert.deepEqual(validateStatusArgs(parseArgs(['status', '5abc']), recorded), {
    hash: '5abc', network: 'solana', cluster: 'testnet',
  });
  assert.deepEqual(validateStatusArgs(parseArgs(['status', '5abc', '--network', 'base']), null), {
    hash: '5abc', network: 'base', cluster: undefined,
  });
  assertUsage(() => validateStatusArgs(parseArgs(['status', '5abc', '--network', 'base']), recorded));
  assertUsage(() => validateStatusArgs(parseArgs(['status', '5abc']), null));
  assertUsage(() => validateStatusArgs(parseArgs(['status']), recorded));
  assertUsage(() => validateStatusArgs(parseArgs(['status', 'a', 'b']), recorded));
});

test('status recorded values win over flags and contradictory flags name both', () => {
  const recorded = { network: /** @type {const} */ ('solana'), cluster: /** @type {const} */ ('testnet') };
  assert.deepEqual(
    validateStatusArgs(parseArgs(['status', '5abc', '--network', 'solana']), recorded),
    { hash: '5abc', network: 'solana', cluster: 'testnet' },
  );
  const withCluster = parseArgs(['status', '5abc', '--network', 'solana']);
  /** @type {any} */ (withCluster.flags).cluster = 'mainnet';
  assertUsage(() => validateStatusArgs(withCluster, recorded));
  assert.throws(
    () => validateStatusArgs(withCluster, recorded),
    (error) => error instanceof UsageError
      && error.message.includes('testnet')
      && error.message.includes('mainnet'),
  );
  const unrecorded = parseArgs(['status', '5abc', '--network', 'base']);
  /** @type {any} */ (unrecorded.flags).cluster = 'mainnet';
  assert.deepEqual(validateStatusArgs(unrecorded, null), {
    hash: '5abc', network: 'base', cluster: 'mainnet',
  });
});

test('accepts --cluster on the eight cluster-aware commands and rejects it elsewhere', () => {
  for (const command of ['create', 'import', 'balance', 'receive', 'send', 'status', 'policy', 'history']) {
    assert.equal(parseArgs([command, '--cluster', 'testnet']).flags.cluster, 'testnet');
  }
  assert.throws(() => parseArgs(['pending', '--cluster', 'testnet']), UsageError);
  assert.throws(() => parseArgs(['approve', '--cluster', 'testnet']), UsageError);
  assert.equal(parseArgs(['history', '--all-clusters']).flags.allClusters, true);
});

test('--cluster requires a cluster value and --all-clusters is history-only', () => {
  assertUsage(() => parseArgs(['balance', '--cluster']));
  assertUsage(() => parseArgs(['balance', '--cluster', 'devnet']));
  for (const command of ['approve', 'cancel', 'pending', 'install', 'uninstall']) {
    assertUsage(() => parseArgs([command, '--cluster', 'testnet']));
  }
  for (const command of ['create', 'import', 'balance', 'receive', 'send', 'status', 'policy', 'approve', 'cancel', 'pending', 'install', 'uninstall']) {
    assertUsage(() => parseArgs([command, '--all-clusters']));
  }
});

test('revoke takes exactly one address and an optional --network', () => {
  assert.deepEqual(validateRevokeArgs(parseArgs(['revoke', '0xabc'])), { address: '0xabc' });
  assert.deepEqual(
    validateRevokeArgs(parseArgs(['revoke', '0xabc', '--network', 'base'])),
    { address: '0xabc', network: 'base' },
  );
  assertUsage(() => validateRevokeArgs(parseArgs(['revoke'])));
  assertUsage(() => validateRevokeArgs(parseArgs(['revoke', '0xabc', '0xdef'])));
  assertUsage(() => validateRevokeArgs(parseArgs(['revoke', '0xabc', '--network', 'polygon'])));
});

test('parseArgs allows --json, --network and --cluster for revoke and nothing else', () => {
  const parsed = parseArgs(['revoke', '0xabc', '--json', '--cluster', 'testnet']);
  assert.equal(parsed.command, 'revoke');
  assert.deepEqual(parsed.positionals, ['0xabc']);
  assert.equal(parsed.flags.json, true);
  assert.equal(parsed.flags.cluster, 'testnet');
  assert.throws(() => parseArgs(['revoke', '0xabc', '--code', 'ABC123']), UsageError);
  assert.throws(() => parseArgs(['revoke', '0xabc', '--amount', '1']), UsageError);
});

test('export requires --network and --out and takes no positionals', () => {
  assert.deepEqual(
    validateExportArgs(parseArgs(['export', '--network', 'base', '--out', './copy.key'])),
    { network: 'base', out: './copy.key' },
  );
  assertUsage(() => validateExportArgs(parseArgs(['export', '--network', 'base'])));
  assertUsage(() => validateExportArgs(parseArgs(['export', '--out', './copy.key'])));
  assertUsage(() => validateExportArgs(parseArgs(['export', '--network', 'polygon', '--out', './k'])));
  assertUsage(() => validateExportArgs(parseArgs(['export', 'x', '--network', 'base', '--out', './k'])));
});

test('parseArgs gives --out a value and knows no --force for export', () => {
  const parsed = parseArgs(['export', '--network', 'solana', '--out', '/tmp/k.key', '--json']);
  assert.equal(parsed.command, 'export');
  assert.equal(parsed.flags.out, '/tmp/k.key');
  assert.equal(parsed.flags.json, true);
  assert.throws(() => parseArgs(['export', '--network', 'base', '--out', './k', '--force']), UsageError);
  assert.throws(() => parseArgs(['export', '--network', 'base', '--out']), UsageError);
});

/**
 * The url form of `pay`'s arguments, narrowed for the assertions that read a property off it.
 *
 * @param {string[]} argv @param {'testnet' | 'mainnet'} cluster
 */
function plain(argv, cluster = 'testnet') {
  const args = validatePayArgs(parseArgs(['pay', ...argv]), cluster);
  if (args.kind !== 'plain') throw new Error(`expected a url, got --request ${args.id}`);
  return args;
}

test('pay takes one url and says what the request will be', () => {
  assert.deepEqual(validatePayArgs(parseArgs(['pay', 'https://api.example.com/premium']), 'testnet'), {
    kind: 'plain',
    url: 'https://api.example.com/premium',
    host: 'api.example.com',
    method: 'GET',
  });
  assert.equal(plain(['https://API.example.com:443/a/b']).url,
    'https://api.example.com/a/b', 'the canonical form is what is asked and what is stored');
});

test('pay drops a query and a fragment before the seller is asked', () => {
  const args = plain(['https://api.example.com/x?q=1#frag']);
  assert.equal(args.url, 'https://api.example.com/x');
  assert.equal(JSON.stringify(args).includes('q=1'), false);
});

test('pay --method is upper-cased, and only GET or POST is a method here', () => {
  assert.equal(plain(['https://a.test/x', '--method', 'post']).method, 'POST');
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'https://a.test/x', '--method', 'DELETE']), 'testnet'));
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'https://a.test/x', '--method', '']), 'testnet'));
});

test('pay --body needs a POST, because a priced GET is not this request', () => {
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'https://a.test/x', '--body', 'hello']), 'testnet'));
  assert.equal(plain(['https://a.test/x', '--method', 'POST', '--body', 'hi']).body, 'hi');
});

test('pay needs a url or --request, and never both', () => {
  assertUsage(() => validatePayArgs(parseArgs(['pay']), 'testnet'));
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'https://a.test/x', 'https://a.test/y']), 'testnet'));
  assertUsage(() => validatePayArgs(parseArgs(['pay', '--request', '01J8Z', 'https://a.test/x']), 'testnet'));
});

test('pay --request carries an id and nothing else', () => {
  assert.deepEqual(validatePayArgs(parseArgs(['pay', '--request', '01J8Z']), 'testnet'),
    { kind: 'request', id: '01J8Z' });
  for (const extra of [['--method', 'POST'], ['--body', 'x'], ['--method', 'GET']]) {
    assertUsage(() => validatePayArgs(parseArgs(['pay', '--request', '01J8Z', ...extra]), 'testnet'));
  }
});

test('pay refuses an endpoint its cluster may not use, before anything is read', () => {
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'http://api.example.com/x']), 'mainnet'));
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'http://example.com:8080/x']), 'testnet'));
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'ftp://api.example.com/x']), 'testnet'));
  assertUsage(() => validatePayArgs(parseArgs(['pay', 'not a url']), 'testnet'));
  assert.equal(plain(['http://localhost:8080/x']).host, 'localhost:8080');
});

test('pay never repeats the credentials of a url it refused', () => {
  const url = 'https://user:hunter2@api.example.com/x';
  assert.throws(() => validatePayArgs(parseArgs(['pay', url]), 'testnet'), (error) => {
    assert.ok(error instanceof UsageError);
    assert.equal(String(error.message).includes('hunter2'), false);
    assert.equal(String(error.detail).includes('hunter2'), false);
    return true;
  });
});

test('parseArgs knows the pay flags and no others', () => {
  const parsed = parseArgs(['pay', 'https://a.test/x', '--json', '--cluster', 'mainnet']);
  assert.equal(parsed.command, 'pay');
  assert.equal(parsed.flags.json, true);
  assert.equal(parsed.flags.cluster, 'mainnet');
  assert.throws(() => parseArgs(['pay', 'https://a.test/x', '--asset', 'USDC']), UsageError);
  assert.throws(() => parseArgs(['pay', 'https://a.test/x', '--dry-run']), UsageError);
  assert.throws(() => parseArgs(['pay', 'https://a.test/x', '--to', '0xabc']), UsageError);
});
