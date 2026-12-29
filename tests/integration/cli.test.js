import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('--version prints the package version and exits 0', () => {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const out = execFileSync(process.execPath, ['bin/agent-pocket-money.mjs', '--version'], { encoding: 'utf8' });
  assert.equal(out.trim(), pkg.version);
});

test('--help documents --cluster, create [--cluster], history --all-clusters, and the scope', () => {
  const out = execFileSync(process.execPath, ['bin/agent-pocket-money.mjs', '--help'], { encoding: 'utf8' });
  assert.match(out, /--cluster/);
  assert.match(out, /create \[--cluster\]/);
  assert.match(out, /history --all-clusters/);
  assert.equal(out.includes('Test networks only.'), false);
  assert.match(out, /testnet is the default; mainnet exists and is opt-in per wallet in the policy file\./);
});
