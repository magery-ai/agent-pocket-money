import { clusterLabel } from './format.mjs';

/** @typedef {import('../../ops/revoke.mjs').RevokeView} RevokeView */
/** @typedef {'solana' | 'base'} Network */

/**
 * The `revoke` human block: one header naming the payee and the network the revoked
 * payments were on, then one line per appended row. A `signed` row prints the hash it
 * put on chain, because `status <hash>` is the only way left to find out what happened
 * to it; an `x402` row prints no hash, because this wallet broadcast nothing and
 * inventing a lookup the operator cannot run would be worse than printing nothing. A
 * revoked row leaves `history --unresolved`, so these lines are where the operator
 * still holds what each payment left behind.
 *
 * @param {RevokeView} view
 * @returns {string}
 */
export function renderRevokeHuman(view) {
  const scope = view.network === 'both'
    ? 'both networks'
    : `${view.network} (${clusterLabel(view.cluster, view.network)})`;
  const lines = [`revoked: ${view.revoked} open payment(s) to ${view.to} on ${scope}`];
  view.refs.forEach((ref, index) => {
    const kind = view.types[index] === 'x402' ? 'payment' : 'send';
    const hash = view.hashes[index];
    lines.push(`  ${view.ids[index]}  revoked ${kind} ${ref}${hash === null ? '' : `  hash ${hash}`}`);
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
