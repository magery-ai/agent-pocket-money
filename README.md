<p align="center">
  <img src="assets/logo.png" width="100%" alt="agent-pocket-money">
</p>

<h1 align="center">agent-pocket-money</h1>

<p align="center">
  <strong>A wallet your agent can spend from — but only after you say yes.</strong>
</p>

<p align="center">
  <a href="https://github.com/magery-ai/agent-pocket-money/releases/latest"><img src="https://img.shields.io/github/v/release/magery-ai/agent-pocket-money?style=flat-square&color=1d5bb0&label=release" alt="Latest release"></a>
  <a href="https://github.com/magery-ai/agent-pocket-money/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-1d5bb0?style=flat-square" alt="MIT license"></a>
  <a href="https://github.com/magery-ai/agent-pocket-money/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/magery-ai/agent-pocket-money/ci.yml?branch=main&style=flat-square&label=tests" alt="Tests"></a>
  <a href="https://agentskills.io"><img src="https://img.shields.io/badge/format-Agent%20Skills-1d5bb0?style=flat-square" alt="Agent Skills format"></a>
  <a href="https://www.npmjs.com/package/@magery-ai/agent-pocket-money"><img src="https://img.shields.io/npm/v/@magery-ai/agent-pocket-money?style=flat-square&color=1d5bb0&label=npm" alt="npm"></a>
  <a href="#platforms"><img src="https://img.shields.io/badge/platforms-linux%20%7C%20macos-1d5bb0?style=flat-square" alt="Linux and macOS"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-spending-works">How spending works</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#platforms">Platforms</a> ·
  <a href="#auditability">Auditability</a>
</p>

<!-- Demo placeholder: add assets/demo.gif here when the recording exists. -->

## What you get

| What you want | How it happens |
|---|---|
| The agent spends on its own (`auto`) | A loop, unattended, inside `maxPerSend` / `maxPerDay` you set. For API calls, paid endpoints, inference. |
| You approve each payment (`confirm`) | The agent quotes the terms and the real fee in chat, you say yes, it sends. The normal path for a first wallet. |
| Nothing drains silently | Every send is signed only after the policy allows it, and the ledger records it before broadcast. |

This is not a wallet for holding value — it is pocket money with the safety on by default.

## How spending works

Before it spends, a quote looks like this:

```console
$ agent-pocket-money send --dry-run --network base --asset USDC --to 0x71C9A4b1C37D1f3B2c1D0e9f8a7b6c5d4e3f4E21 --amount 0.05
network: base (sepolia)
asset:   USDC
to:      0x71C9A4b1C37D1f3B2c1D0e9f8a7b6c5d4e3f4E21
amount:  0.05
fee est: 0.000012 ETH (not counted against the limit)
would send: yes
```

An agent does not remember the flags. It reads
[SKILL.md](skills/agent-pocket-money/SKILL.md) and follows it.

For a human working in a shell rather than in chat, the CLI also supports a
terminal-only approval: `agent-pocket-money approve <id>`, then
`agent-pocket-money send --request <id>`.

| Mode | On `send` |
|---|---|
| `confirm` (written by create) | Nothing is signed. A single-use request is written, the id and terms are printed, the command exits `11`. `approve <id>`, then `send --request <id>`. |
| `auto` | The guards run and the transfer is signed and broadcast. No prompt, no TTY, no stdin. |

The trade-off is honest: `auto` is what makes an agent useful in a loop, and it
is also the mode where a mistake or a prompt injection costs money without a
human seeing it first. The limits and the small balance are the control.

The confirmation is a ritual pause, not a security boundary — the limits and
the small balance are the boundary.

## Where do I start

| You are | Start here |
|---|---|
| A human who wants to watch | [How spending works](#how-spending-works) — see the chat flow |
| An agent about to spend | [SKILL.md](skills/agent-pocket-money/SKILL.md) — it is your manual |
| A developer integrating | [Commands](#commands) and [Exit codes](#exit-codes) |

## What it looks like

```console
$ agent-pocket-money send --network base --asset USDC --to 0x71C9A4b1C37D1f3B2c1D0e9f8a7b6c5d4e3f4E21 --amount 0.05
approval required
request: 01M9PXX2WRKSH7EV56HREYDRY5
network: base (sepolia)
asset:   USDC
to:      0x71C9A4b1C37D1f3B2c1D0e9f8a7b6c5d4e3f4E21
amount:  0.05
fee est: 0.000012 ETH (not counted against the limit)
expires: 2026-12-13T05:42:11.000Z (15 minutes)
nothing was signed.

ask the human to run:
  agent-pocket-money approve 01M9PXX2WRKSH7EV56HREYDRY5

$ agent-pocket-money approve 01M9PXX2WRKSH7EV56HREYDRY5
request: 01M9PXX2WRKSH7EV56HREYDRY5
network: base (sepolia)
asset:   USDC
to:      0x71C9A4b1C37D1f3B2c1D0e9f8a7b6c5d4e3f4E21
amount:  0.05
remaining today: 0.50 USDC
expires: 2026-12-13T05:42:11.000Z
type the amount to approve: 0.05
approved 01M9PXX2WRKSH7EV56HREYDRY5
next: agent-pocket-money send --request 01M9PXX2WRKSH7EV56HREYDRY5

$ agent-pocket-money send --request 01M9PXX2WRKSH7EV56HREYDRY5
sent
hash:    0x9f2c4d6e8a1b3c5d7e9f0a2b4c6d8e1f3a5b7c9d0e2f4a6b8c1d3e5f7a9b0c2d
network: base (sepolia)
asset:   USDC
amount:  0.05
fee:     0.000012 ETH
outcome: settled
```

## Quick start

Requires Node.js ≥ 22.18 on Linux or macOS.

```sh
npm install -g @magery-ai/agent-pocket-money
agent-pocket-money install --agent claude        # or openclaw / codex; copies only SKILL.md + references/
agent-pocket-money create
```

Fund the new addresses from testnet faucets before the first send: SOL from
https://faucet.solana.com, Base Sepolia ETH from
https://www.alchemy.com/faucets/base-sepolia, USDC on both networks from
https://faucet.circle.com. The wallet never funds itself.

A human can paste this repository link into an agent and the agent does the
rest. `agent-pocket-money install` copies only the skill (SKILL.md and its
references/) into the agent's skills root, prints every path it wrote, and prints
the next command to run.
`agent-pocket-money create` prints both addresses and the policy path, then
stops: the policy is closed until a human edits it.

The skill follows the agentskills.io spec, so an agent reads it natively.

The state home is `~/.agent-pocket-money`, overridable with
`AGENT_POCKET_MONEY_HOME`.

For one-off read-only commands, `npx` works without a global install:

```sh
npx @magery-ai/agent-pocket-money balance
```

Use the global install for `agent-pocket-money install` and
`agent-pocket-money create`, because the skill lives in the package.

### Not for

- Not a treasury. Pocket money only. Keep the balance small.
- Not a custodian. Keys live on disk at `~/.agent-pocket-money`.
- Not a boundary against a shell. A shell-capable agent can read the key file or rewrite the policy. The policy stops mistakes and prompt injection, not an attacker with shell.
- Windows is not supported in v0.1 by design: POSIX file modes and the single-writer lock have no honest equivalent on NTFS.

### Why not a wallet

- A wallet asks a human to hold value. This asks a human to set a limit.
- A wallet is built for a person at a screen. This is built for an agent in a loop.
- A wallet hides the machinery. This ships the source: no build step, ≤150 lines
  per file, exact dependency pins.

## Safety

- **Small balance.** Pocket money, not a treasury. Do not put a lot in.
- **Closed by default.** Every limit is zero until a human edits the policy file.
- **Read-only by design.** `policy.json` is `0444`: to change a limit, a human
  runs `chmod 0644`, edits, then `chmod 0444`. No command rewrites a limit for
  you.
- **Deterministic guard.** `maxPerSend` and `maxPerDay`, per network and asset,
  in native units. No oracle, no USD value, no hidden rule.
- **Approval in `confirm` mode.** One exact recipient and amount, one use.
  Nothing is signed before the approval exists.
- **Signed before broadcast.** The signed row is durable in the ledger before
  the network sees it. Every retry re-broadcasts the identical bytes.
- **No silent retry.** An unknown outcome is reported as unknown and resolved
  explicitly.
- **No backup in v0.1.** The key files are the only copy. Losing them loses the
  funds; `create` says so.

`confirm` is the default when the policy is created. There is no `confirmAbove`
threshold in v0.1.

The honest limit: the policy protects against mistakes and prompt injection,
not against a malicious agent with shell access. A shell-capable process can
read the key file or rewrite the policy. That is deterrence, not a boundary. The
small balance is the real control.

## Commands

| Command | What it does |
|---|---|
| `agent-pocket-money create` | Create both keys, a closed `confirm` policy, and an empty ledger. |
| `agent-pocket-money import` | Import one network's private key from a `0600` file; creates the closed policy and ledger if absent. |
| `agent-pocket-money balance` | Show on-chain balances and today's remaining limits. |
| `agent-pocket-money receive` | Show the receive address for `--network`. |
| `agent-pocket-money send` | Send under the policy; creates an approval request in `confirm` mode. An identical send reuses it: `existing request reused` when unapproved, `already approved; run send --request <id>` when approved. `--dry-run` quotes without signing (see [How spending works](#how-spending-works)). |
| `agent-pocket-money approve <id>` | The only interactive command: type the amount to approve a request. |
| `agent-pocket-money cancel <id>` | Cancel one pending approval request; signs nothing. |
| `agent-pocket-money pending` | List open approval requests. It never writes a live request; expired files are unlinked lazily, which is the only filesystem effect. |
| `agent-pocket-money policy` | Show the policy path, mode, limits, remaining budget, and exact keys. |
| `agent-pocket-money history` | Show ledger rows, oldest first; `--unresolved` shows only open `signed` rows. |
| `agent-pocket-money status <hash>` | Ask the chain about one transaction. Writes nothing. |
| `agent-pocket-money install --agent <name>` | Copy the skill into an agent's skills root. |
| `agent-pocket-money uninstall --agent <name>` | Remove only the files `agent-pocket-money install` wrote. |

Approval request ids are ULIDs: 26 characters, uppercase, for example `01M9PXX2WRKSH7EV56HREYDRY5`. Copy the id from the `send` output.

`--json` is available on `balance`, `history`, `status`, `send`, `cancel`,
`pending` and `policy` for machine-readable output with stable field names;
human output stays the default.

## Exit codes

| Code | Meaning |
|---:|---|
| `0` | Success; for `status`, settled |
| `1` | Bug in this tool |
| `2` | Usage or configuration error |
| `3` | Denied: exceeds `maxPerSend` |
| `4` | Denied: exceeds `maxPerDay` |
| `5` | Outcome unknown; for `status`, no record at the node |
| `6` | Insufficient funds, including the fee |
| `7` | Too many open signed transactions for this network |
| `8` | Chain, RPC or preflight error before signing, or a broadcast definitively rejected after signing |
| `9` | Transaction reverted on chain |
| `10` | Busy: another `agent-pocket-money` process holds the write lock; retry |
| `11` | Approval required: show the human the request id and terms; nothing signed |
| `12` | Approval request unusable: expired, unknown, used, or terms changed |
| `13` | Too many open approval requests (limit 10); clear one or wait for expiry |

`11` and `12` were added instead of renumbering `0`–`10`, so an agent that
already learned the table does not have to relearn it. `11` means "show the
human the id and terms". `12` means "start over with a new request", never "fix
the flags".

`13` is a fixed resource bound, not a policy field. Run
`agent-pocket-money pending`, then `agent-pocket-money cancel <id>` for requests
you no longer want, or wait for expiry.

## Platforms

| Platform | Architecture | Status |
|---|---|---|
| Linux | x64, arm64 | supported |
| macOS | arm64, x64 | supported |
| Windows | any | not supported in v0.1 |

Node.js 22 and 24 are tested in CI on both platforms.

Windows is an explicit non-goal for v0.1: POSIX file modes (`0600`/`0444`) and
the single-writer lock have no honest equivalent on NTFS. Claiming support
without them would be a lie in a product whose selling point is honesty. Windows
is planned for a later release, not promised.

If a global npm install fails with `EACCES` on a system Node, use a Node version
manager such as nvm, or set a user-owned prefix with
`npm config set prefix ~/.npm-global`. The installer never changes your system
for you.

## Auditability

- Plain ESM with JSDoc types. No build step: the file that runs is the file that
  was reviewed.
- Every file under `src/`, `bin/` and `scripts/` is at most 150 lines, enforced
  in CI.
- Exact dependency pins, no ranges. Four runtime dependencies in total.
- The ledger is append-only, and every signed transaction is durable before it
  is broadcast.
- gitleaks runs over the full history in CI.

## FAQ

**Is this a wallet?**
Not for holding value. Keys live on disk at `~/.agent-pocket-money`; no custodian, no backup in v0.1.

**Can the agent drain it?**
Only up to the policy limits, and the policy is closed by default. A shell-capable agent can rewrite the policy, so the small balance is the real control.

**Windows?**
Not supported in v0.1: POSIX file modes and the lock have no NTFS equivalent.

## Links

- [SECURITY.md](SECURITY.md)
- [LICENSE](LICENSE)
- [SKILL.md](skills/agent-pocket-money/SKILL.md)
- [CHANGELOG.md](CHANGELOG.md)

## Related work

- [x402](https://github.com/x402-foundation/x402) — open standard for HTTP 402 payments; per-request billing for APIs and agents.
- [L402](https://github.com/lightninglabs/L402) — Lightning micropayments plus macaroons for pay-per-request API access.
- [AgentKit](https://github.com/coinbase/agentkit) — Coinbase's toolkit for giving agents wallets and onchain actions.
- [AP2](https://github.com/google-agentic-commerce/AP2) — Agent Payments Protocol for agent-initiated payments with verifiable mandates.
