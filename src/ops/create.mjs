import { withLock } from '../ledger/lock.mjs';
import { UsageError } from '../shared/errors.mjs';
import { baseKeyPath, policyPath, solanaKeyPath } from '../shared/paths.mjs';
import { ensureHome, ensureInitialState } from '../wallet/init.mjs';
import { generateSeedHex, keyExists, writeKeyFile } from '../wallet/keys.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {{ solana: string, base: string }} Addresses */
/** @typedef {{ addresses: Addresses, policyPath: string, humanLines: string[] }} CreateResult */

/**
 * Generate both keys, write them `0600`, and lay down the closed policy and an
 * empty ledger, under the global state lock. Either existing key is a refusal:
 * v0.1 has no replace path (§13).
 *
 * @param {{ home: string, adapters: Adapters }} args
 * @returns {Promise<CreateResult>}
 */
export async function createWallet({ home, adapters }) {
  ensureHome(home);
  return withLock(home, () => {
    const solanaPath = solanaKeyPath(home);
    const basePath = baseKeyPath(home);
    if (keyExists(solanaPath)) throw refuses(solanaPath);
    if (keyExists(basePath)) throw refuses(basePath);

    const solanaSeed = generateSeedHex();
    const baseSeed = generateSeedHex();
    const addresses = {
      solana: adapters.solana.addressOf(solanaSeed),
      base: adapters.base.addressOf(baseSeed),
    };

    writeKeyFile(solanaPath, solanaSeed);
    writeKeyFile(basePath, baseSeed);
    ensureInitialState(home);

    const path = policyPath(home);
    return { addresses, policyPath: path, humanLines: humanLines(addresses, path) };
  });
}

/**
 * The §8.1 create block. `for the human:` labels the chmod ritual as the
 * human's next step; it is never an instruction to the agent.
 *
 * @param {Addresses} addresses
 * @param {string} path
 * @returns {string[]}
 */
function humanLines(addresses, path) {
  return [
    `solana (devnet):  ${addresses.solana}`,
    `base   (sepolia): ${addresses.base}`,
    `policy: ${path}`,
    'mode:   confirm (closed until a human edits the policy)',
    '',
    'The key files are the only copy; copy them yourself, keeping mode 0600.',
    '',
    'for the human:',
    `  chmod 0644 ${path}`,
    '  edit the JSON',
    `  chmod 0444 ${path}`,
  ];
}

/** @param {string} path @returns {UsageError} */
function refuses(path) {
  return new UsageError(
    'usage',
    `usage: key file ${path} already exists; create refuses to overwrite`,
    { path },
  );
}
