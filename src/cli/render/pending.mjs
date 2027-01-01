/**
 * @typedef {object} PendingView
 * @property {string} id
 * @property {string} cluster
 * @property {string} network
 * @property {string} asset
 * @property {string} amount
 * @property {string} to
 * @property {string} expiresAt
 * @property {boolean} approved
 * @property {'x402'} [kind]
 * @property {string} [host]
 * @property {string} [url]
 * @property {'GET' | 'POST'} [method]
 */

/** @typedef {{ id: string, cluster: string, network: string, asset: string, amount: string, to: string, expires: string, approved: string }} TableRow */

/**
 * The §8.1 pending table: id, cluster, terms, expiry and approved state,
 * oldest first (the op already sorts by ULID). Expiry shows the UTC clock
 * time. An x402 request also gets one indented line naming the endpoint its
 * consent was given for: the payee address alone does not say what is being bought.
 *
 * @param {{ requests: PendingView[] }} view
 * @returns {string}
 */
export function renderPendingHuman(view) {
  const rows = view.requests.map((request) => ({
    id: request.id,
    cluster: request.cluster,
    network: request.network,
    asset: request.asset,
    amount: request.amount,
    to: request.to,
    expires: timeOf(request.expiresAt),
    approved: request.approved ? 'yes' : 'no',
  }));
  const width = {
    id: columnWidth('id', rows, 'id', 10),
    cluster: columnWidth('cluster', rows, 'cluster', 9),
    network: columnWidth('network', rows, 'network', 9),
    asset: columnWidth('asset', rows, 'asset', 7),
    amount: columnWidth('amount', rows, 'amount', 8),
    to: columnWidth('to', rows, 'to', 10),
    expires: columnWidth('expires', rows, 'expires', 10),
  };
  const lines = [headerLine(width)];
  for (const [index, row] of rows.entries()) {
    lines.push(rowLine(row, width));
    const request = view.requests[index];
    if (request.url !== undefined) lines.push(`  pay: ${request.method} ${request.url}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * @param {{ requests: PendingView[] }} view
 * @returns {{ requests: PendingView[] }}
 */
export function renderPendingJson(view) {
  return {
    requests: view.requests.map((request) => ({
      id: request.id,
      cluster: request.cluster,
      network: request.network,
      asset: request.asset,
      amount: request.amount,
      to: request.to,
      expiresAt: request.expiresAt,
      approved: request.approved,
      ...termsOf(request),
    })),
  };
}

/**
 * The endpoint keys, present only for an x402 request so a send keeps the exact JSON
 * shape it had before x402 existed.
 *
 * @param {PendingView} request
 * @returns {Record<string, string>}
 */
function termsOf(request) {
  if (request.kind !== 'x402') return {};
  return { kind: request.kind, host: /** @type {string} */ (request.host),
    url: /** @type {string} */ (request.url), method: /** @type {string} */ (request.method) };
}

/**
 * @param {string} expiresAt ISO instant
 * @returns {string} `HH:MM` in UTC
 */
function timeOf(expiresAt) {
  return expiresAt.slice(11, 16);
}

/**
 * @param {string} header
 * @param {TableRow[]} rows
 * @param {keyof TableRow} key
 * @param {number} min
 * @returns {number}
 */
function columnWidth(header, rows, key, min) {
  const longest = Math.max(header.length, ...rows.map((row) => row[key].length));
  return Math.max(min, longest + 2);
}

/** @param {Record<string, number>} width @returns {string} */
function headerLine(width) {
  return `${'id'.padEnd(width.id)}${'cluster'.padEnd(width.cluster)}${'network'.padEnd(width.network)}`
    + `${'asset'.padEnd(width.asset)}${'amount'.padEnd(width.amount)}${'to'.padEnd(width.to)}`
    + `${'expires'.padEnd(width.expires)}approved`;
}

/**
 * @param {TableRow} row
 * @param {Record<string, number>} width
 * @returns {string}
 */
function rowLine(row, width) {
  return `${row.id.padEnd(width.id)}${row.cluster.padEnd(width.cluster)}${row.network.padEnd(width.network)}`
    + `${row.asset.padEnd(width.asset)}${row.amount.padEnd(width.amount)}${row.to.padEnd(width.to)}`
    + `${row.expires.padEnd(width.expires)}${row.approved}`;
}
