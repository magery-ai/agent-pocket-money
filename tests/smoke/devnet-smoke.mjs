#!/usr/bin/env node
/**
 * Opt-in Solana Devnet / Base Sepolia smoke test (ruling R36a).
 *
 * This file is deliberately NOT named `*.test.js`: `node --test` never picks it
 * up, the default suite stays at 0 skipped, and CI never touches the network.
 * Run it by hand with a faucet-funded throwaway key that you are willing to
 * expose to this local process:
 *
 *   AGENT_POCKET_MONEY_DEVNET_SMOKE=1 \
 *   AGENT_POCKET_MONEY_SMOKE_KEY=<64 lowercase hex chars> \
 *   [AGENT_POCKET_MONEY_SMOKE_NETWORK=solana|base] \
 *   node tests/smoke/devnet-smoke.mjs
 *
 * It writes the key into a fresh temporary state home, reads the live balance
 * from the configured chain, prints the public balance numbers and deletes the
 * home. It never prints the key or a transaction body. Without the flag it
 * exits non-zero immediately instead of silently passing. The temp home is
 * removed on every error path, including a rejected `dispatch`.
 */
import { chmodSync, writeFileSync } from 'node:fs';
import { dispatch } from '../../src/cli/dispatch.mjs';
import { clusterKeyPath, policyPath } from '../../src/shared/paths.mjs';
import { writeKeyFile } from '../../src/wallet/keys.mjs';
import { makeHome, removeHome } from '../helpers/tmp-home.mjs';

const FLAG = 'AGENT_POCKET_MONEY_DEVNET_SMOKE';
const KEY = 'AGENT_POCKET_MONEY_SMOKE_KEY';
const NETWORK = 'AGENT_POCKET_MONEY_SMOKE_NETWORK';
const KEY_PATTERN = /^[0-9a-f]{64}$/;

/** The closed policy is enough for a read-only balance call. */
const POLICY = {
  mode: 'confirm',
  solana: { SOL: { maxPerSend: '0', maxPerDay: '0' }, USDC: { maxPerSend: '0', maxPerDay: '0' } },
  base: { ETH: { maxPerSend: '0', maxPerDay: '0' }, USDC: { maxPerSend: '0', maxPerDay: '0' } },
};

/** @param {string} message @returns {never} */
function fail(message) {
  throw new Error(message);
}

async function main() {
  if (process.env[FLAG] !== '1') {
    fail(`refusing to run: set ${FLAG}=1 to opt in (this test touches a live testnet)`);
  }
  const key = process.env[KEY] ?? '';
  if (!KEY_PATTERN.test(key)) {
    fail(`${KEY} must hold a 64-character lowercase hex throwaway key`);
  }
  const network = process.env[NETWORK] ?? 'solana';
  if (network !== 'solana' && network !== 'base') {
    fail(`${NETWORK} must be "solana" or "base"`);
  }

  const home = makeHome('agent-pocket-money-smoke-');
  try {
    writeKeyFile(network === 'solana' ? clusterKeyPath(home, 'testnet', 'solana') : clusterKeyPath(home, 'testnet', 'base'), key);
    writeFileSync(policyPath(home), `${JSON.stringify(POLICY, null, 2)}\n`);
    chmodSync(policyPath(home), 0o444);

    /** @type {string[]} */ const out = [];
    /** @type {string[]} */ const err = [];
    const code = await dispatch(['balance', '--network', network, '--json'], {
      home,
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    });
    if (code !== 0) {
      process.stderr.write(err.join(''));
      fail(`balance failed (exit ${code})`);
    }
    const view = JSON.parse(out.join(''));
    const networkView = view.networks.find(
      (/** @type {{ network: string }} */ entry) => entry.network === network,
    );
    if (networkView === undefined) fail(`no ${network} balance in the result`);
    const summary = networkView.assets
      .map((/** @type {{ symbol: string, balance: string }} */ asset) =>
        `${asset.symbol}=${asset.balance}`)
      .join(' ');
    console.log(`devnet-smoke: OK ${network} ${summary}`);
  } finally {
    removeHome(home);
  }
}

main().catch((error) => {
  console.error(`devnet-smoke: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
