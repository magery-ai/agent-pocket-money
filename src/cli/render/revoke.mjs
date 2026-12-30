import { clusterLabel } from './format.mjs';

/** @typedef {import('../../ops/revoke.mjs').RevokeView} RevokeView */
/** @typedef {'solana' | 'base'} Network */

/**
 * The `revoke` human block: one header naming the payee and the network the
 * revoked sends were on, then one line per appended row with the send it closed and
 * the hash that send put on chain. A revoked row leaves `history --unresolved`, so
 * these lines are where the operator still holds those hashes.
 *
 * @param {RevokeView} view
 * @returns {string}
 */
export function renderRevokeHuman(view) {
  const scope = view.network === 'both'
    ? 'both networks'
    : `${view.network} (${clusterLabel(view.cluster, view.network)})`;
  const lines = [`revoked: ${view.revoked} open send(s) to ${view.to} on ${scope}`];
  view.refs.forEach((ref, index) => {
    lines.push(`  ${view.ids[index]}  revoked send ${ref}  hash ${view.hashes[index]}`);
  });
  return `${lines.join('\n')}\n`;
}

/**
 * The `revoke --json` shape: which cluster and network, the canonical address, how
 * many rows were appended, and their ids. Never the ledger row itself.
 *
 * @param {RevokeView} view
 * @returns {{ cluster: string, network: Network | 'both', to: string, revoked: number, ids: string[] }}
 */
export function renderRevokeJson(view) {
  return {
    cluster: view.cluster,
    network: view.network,
    to: view.to,
    revoked: view.revoked,
    ids: view.ids,
  };
}
