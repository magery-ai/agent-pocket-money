import { UsageError } from '../shared/errors.mjs';
import { keyPath } from '../shared/paths.mjs';
import { writeKeyFile } from '../wallet/keys.mjs';
import { checkDestination, destinationError } from './export-dest.mjs';
import { adapterFor, readKeyHex } from './send-terms.mjs';

/** @typedef {import('../net/adapter.mjs').ChainAdapter} ChainAdapter */
/** @typedef {import('../net/cluster.mjs').Cluster} Cluster */
/** @typedef {{ solana: ChainAdapter, base: ChainAdapter }} Adapters */
/** @typedef {import('../ledger/schema.mjs').Network} Network */
/** @typedef {{ cluster: Cluster, network: Network, address: string, out: string }} ExportView */

const KEY_PATTERN = /^[0-9a-f]{64}$/;

/**
 * `export --network <net> --out <path>`: copy one stored key to a file the human
 * chooses, so a wallet can move between machines without the agent ever seeing the
 * hex. The destination is checked in full before the key is read, so a refusal
 * never touches key material and never leaves a file behind. The copy is written by
 * `writeKeyFile`: a same-directory temp file at `0600`, fsynced and renamed, so no
 * reader sees a partial key. The hex is never printed, only the derived address and
 * the resolved path, and that is the whole point: the human gets a file, not a
 * secret pasted into a transcript. Missing parent directories are created at `0700`.
 *
 * @param {{ home: string, adapters: Adapters, cluster: Cluster, network: string, out: string }} args
 * @returns {Promise<ExportView>}
 */
export async function exportKey({ home, adapters, cluster, network, out }) {
  const destination = checkDestination(home, out);
  const adapter = adapterFor(network, adapters);
  const hex = readStoredKey(home, cluster, network);
  try {
    writeKeyFile(destination, hex);
  } catch (error) {
    throw destinationError(error, destination);
  }
  return { cluster, network: adapter.network, address: adapter.addressOf(hex), out: destination };
}

/**
 * The stored key for one network, through the same resolver every command uses, so a
 * 0.2.x legacy testnet key exports from where it lives. A missing file is reported by
 * `readKeyHex` with its path; a file that holds something else is reported here with
 * the same detail, because the writer's complaint ("key material must be 64 lowercase
 * hex characters") names no file and gives no remedy. Neither message contains the
 * key, only the path it came from.
 *
 * @param {string} home
 * @param {Cluster} cluster
 * @param {string} network
 * @returns {string}
 */
function readStoredKey(home, cluster, network) {
  const path = keyPath(home, cluster, /** @type {Network} */ (network));
  const hex = readKeyHex(home, cluster, network);
  if (!KEY_PATTERN.test(hex)) {
    throw new UsageError(
      'usage',
      `usage: key file ${path} does not hold 64 lowercase hex characters; fix the file or run: import`,
      { path },
    );
  }
  return hex;
}
