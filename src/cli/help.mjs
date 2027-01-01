import { readFileSync } from 'node:fs';

const USAGE = 'usage: agent-pocket-money <command> [options]';

export const HELP = `${USAGE}

Commands:
  create [--cluster]           Create both keys, a closed policy, and a ledger
  import --network <net> --key-file <path>
                               Import one network's key from a 0600 file
  export --network <net> --out <path>
                               Copy one key to a new 0600 file for the human
  balance [--network] [--json] Show balances and today's remaining limits
  receive --network <net>      Show the receive address
  send --network <net> --asset <asset> --to <address> --amount <amount> [--dry-run]
                               Send under the policy; --dry-run quotes only
  pay <url> [--method GET|POST] [--body <text>] [--json]
                               Pay an x402 endpoint under the same policy
  pay --request <id> [--json]  Pay an approved x402 request; spends the approval
  approve <id> [--code <code>] Approve a pending request; --code needs no TTY
  cancel <id> [--json]         Cancel a pending request; signs nothing
  pending [--json]             List open approval requests
  policy [--json]              Show the policy and remaining budget
  revoke <address> [--network] [--json]
                               Withdraw a payee from the allowlist
  history [--network] [--asset] [--unresolved] [--all-clusters] [--json]
                               Show ledger rows, oldest first
  status <hash> [--network] [--json]
                               Ask the chain about one transaction
  install --agent <agent>      Copy the skill into an agent's skills root
  uninstall --agent <agent>    Remove only the files install wrote

Command flags:
  --cluster <testnet|mainnet>  Pick the cluster; testnet is always allowed,
                               mainnet only when the policy already says mainnet
  --all-clusters               history --all-clusters shows rows from both clusters

Global flags (before the command):
  -h, --help                   Print this help and exit
  -V, --version                Print the package version and exit
  --debug                      Print stack traces to stderr only

Networks: solana (Devnet), base (Sepolia); testnet is the default; mainnet exists and is opt-in per wallet in the policy file.
`;

/** @returns {string} */
export function packageVersion() {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  return String(pkg.version);
}
