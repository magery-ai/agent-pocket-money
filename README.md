<p align="center">
  <img src="https://raw.githubusercontent.com/magery-ai/agent-pocket-money/main/assets/logo.png" width="100%" alt="agent-pocket-money">
</p>

<h1 align="center">agent-pocket-money</h1>

<p align="center">
  <strong>Pocket money for your AI agent.<br>
  Small and local, with limits you set.<br>
  It pays inside them on its own. Or it pays only after you say yes.</strong>
</p>

<p align="center">
  <a href="https://github.com/magery-ai/agent-pocket-money/releases/latest"><img src="https://img.shields.io/github/v/release/magery-ai/agent-pocket-money?style=flat-square&color=1d5bb0&label=release" alt="Latest release"></a>
  <a href="https://github.com/magery-ai/agent-pocket-money/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-MIT-1d5bb0?style=flat-square" alt="MIT license"></a>
  <a href="https://agentskills.io"><img src="https://img.shields.io/badge/format-Agent%20Skills-1d5bb0?style=flat-square" alt="Agent Skills format"></a>
  <a href="https://www.npmjs.com/package/@magery-ai/agent-pocket-money"><img src="https://img.shields.io/npm/v/@magery-ai/agent-pocket-money?style=flat-square&color=1d5bb0&label=npm" alt="npm"></a>
  <a href="#platforms"><img src="https://img.shields.io/badge/platforms-linux%20%7C%20macos-1d5bb0?style=flat-square" alt="Linux and macOS"></a>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#demo">Demo</a> ·
  <a href="#paying-for-x402-apis">Paying for x402 APIs</a> ·
  <a href="#how-spending-works">How spending works</a> ·
  <a href="#choosing-a-cluster">Choosing a cluster</a> ·
  <a href="#safety">Safety</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#platforms">Platforms</a> ·
  <a href="#auditability">Auditability</a>
</p>

## What you get

| Mode | Caps (`maxPerSend` / `maxPerDay`) | Human approval | Payee allowlist | When the agent pays |
|---|---|---|---|---|
| `confirm` (default) | yes | every payment (one-time code) | n/a | after you approve each payment |
| `allowlist` | yes | first payment to a new payee (one-time code) | yes — payees already in the ledger | any known payee without asking; a new payee asks for a code |
| `auto` | yes | no | no | any address, inside the caps |

The allowlist is not a separate list to maintain: it is the `to` already in the ledger for this cluster and network. A payee counts once a payment to it is signed, so an open row — including an unknown outcome — already puts it on the allowlist, and it covers every asset on that cluster and network. A failed, expired or revoked send does not count: `agent-pocket-money revoke <address>` appends a `revoked` row for each open send to that payee and it becomes a new payee again. A new wallet starts in `confirm`; the caps are the same in all three modes.

| What you want | How it happens |
|---|---|
| Nothing drains silently | Every send is signed only after the policy allows it, and the ledger records it before broadcast. |

It holds a small balance by design; the limits are the control. Every limit is closed until you open it.

## Demo

<img src="https://raw.githubusercontent.com/magery-ai/agent-pocket-money/main/assets/demo.gif" width="720" alt="Chat demo, readable 76-column capture: the agent installs agent-pocket-money, the human sets the limit in chat, and the first payment settles on devnet">

The agent installs the wallet, the human sets the limit in chat, and the first payment settles on devnet.

## Paying for x402 APIs

An x402 API answers `402 Payment Required` with a price in USDC. This wallet pays it: `agent-pocket-money pay https://api.example.com/data` reads the offer, applies the same mode, the same `maxPerSend` and `maxPerDay`, and either pays or asks for a code — then prints the receipt and the body you paid for. Buying from one of these APIs no longer needs a second wallet of its own; the [x402 skills](https://github.com/magery-ai/x402-buy-and-sell-skills) remain the other half of the loop, the side that puts a USDC price on your own endpoint.

It is the same money, not a second wallet. An x402 payment is one USDC amount to one address, so it lands in the same ledger, spends the same daily budget, and puts the payee on the same allowlist; the second payment to a known endpoint needs no code in `allowlist` mode. No x402 SDK is involved: the client is this package's own, built on the same four dependencies, and it speaks x402 v2 — `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`. USDC on Base and Solana only. The signed authorization is never stored and never printed, so nothing on disk can be replayed.

A refusal (`14`) means the offer is not one this wallet pays — another network, another asset, a scheme like `upto`, a zero price — and it signs nothing.

## How spending works

Money leaves the wallet two ways. The wallet, the policy and the limits are the same in both. The only difference is whether a human is there when the signature happens.

### When you approve

You ask the agent to pay. It shows the terms, and nothing is signed yet:

```text
you:    Send 0.05 USDC to 0x71C9A4b1C37D1f3B2c1D0e9f8a7b6c5d4e3f4E21 on Base.

agent:  approval required
        request:  01M9PXX2WRKSH7EV56HREYDRY5
        cluster:  testnet
        network:  base (sepolia)
        asset:    USDC
        amount:   0.05
        fee est:  0.000012 ETH (not counted against the limit)
        expires:  in 15 minutes
        nothing was signed.

you:    yes

agent:  sent
        cluster:  testnet
        hash:     0x9f2c4d6e8a1b3c5d7e9f0a2b4c6d8e1f3a5b7c9d0e2f4a6b8c1d3e5f7a9b0c2d
        network:  base (sepolia)
        amount:   0.05 USDC
        outcome:  settled
```

The request is single use. A wrong amount at the approval step rejects it, and an unapproved request expires in 15 minutes.

In a terminal the same payment is three commands. `send` prints the request id, `approve <id>` asks you to type the amount, and `send --request <id>` signs and broadcasts. Add `--dry-run` to `send` to see the same quote and stop there, with nothing signed, no ledger row and no request file.

In chat, `send` also prints a one-time code. The human repeats that code, and the agent runs `agent-pocket-money approve <id> --code <CODE>`; a terminal user can still run `approve <id>` and type the amount. The code is a consent ritual, not a secret: it proves a human saw the terms.

### When the agent pays alone

`auto` mode is the same wallet with no human in the loop. The agent calls `send`, the guards check the limits, and the payment goes out:

```text
$ agent-pocket-money send --network base --asset USDC --to 0x71C9A4b1C37D1f3B2c1D0e9f8a7b6c5d4e3f4E21 --amount 0.02
sent
cluster: testnet
hash:    0x4b8e1c9d7f2a60315c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0e9f8a7b
network: base (sepolia)
asset:   USDC
amount:  0.02
fee:     0.000009 ETH
outcome: settled
```

Inside the limits the agent is free, and outside them nothing is signed. That is what makes it useful in a loop. It is also the mode where a mistake or a prompt injection costs money before anyone looks, so the limits and the small balance are the whole boundary.

The mode is a field in `policy.json`: `confirm`, `allowlist` or `auto`. A new
wallet is created in `confirm`.

## Choosing a cluster

A wallet runs on one cluster: `testnet` (the default) or `mainnet`. A cluster
changes four things:

- which RPC endpoint and USDC address are used;
- which key file signs, under `keys/<cluster>/<network>.key`;
- which limits apply: one shared limit block serves both clusters, with the
  daily total counted per cluster;
- what the CLI prints, including a `cluster:` line and `(devnet)` / `(sepolia)`
  / `(mainnet)` network labels.

Testnet moves worthless test funds from faucets; mainnet moves real money, with no
seed phrase and no recovery, and the limits are the only guard. Mainnet is
opt-in per wallet: `agent-pocket-money create --cluster mainnet` prints a
five-line warning and requires a human at the terminal to type `mainnet`;
without a TTY it exits `2` and writes nothing.

`--cluster` is accepted by `create`, `import`, `export`, `balance`, `receive`,
`send`, `status`, `policy`, `revoke` and `history`; with no flag the policy's
cluster wins. It can only downgrade: `--cluster testnet` is always allowed, while
`--cluster mainnet` is refused unless the policy already says `mainnet` (except the
typed `create --cluster mainnet` confirmation for a new wallet above). `create`
refuses to change an existing policy's cluster — set `"cluster"` in the policy
file and re-run, because the policy file records the decision.

A 0.2.x wallet keeps its keys at `keys/solana.key` and `keys/base.key`. Testnet
still reads those legacy paths when the cluster path is missing, and never moves
them automatically. If you want the tidy layout, this migration is optional:
`mkdir -p keys/testnet && mv keys/solana.key keys/testnet/solana.key` (and the
same for base).

## Where do I start

| You are | Start here |
|---|---|
| A human who wants to watch | [How spending works](#how-spending-works) — one full payment, start to finish |
| An agent about to spend | [SKILL.md](skills/agent-pocket-money/SKILL.md) — it is your manual |
| A developer integrating | [Commands](#commands) and [Exit codes](#exit-codes) |

## Quick start

Requires Node.js ≥ 22.18 on Linux or macOS.

```sh
npm install -g @magery-ai/agent-pocket-money
agent-pocket-money install --agent claude        # or openclaw / codex; copies only SKILL.md + references/
agent-pocket-money create
```

If the global install fails with `EACCES`, run `npm config set prefix ~/.npm-global` and retry — the package installs into your own home.

Fund the new addresses before the first send. `create` makes a `testnet` wallet
by default: SOL from https://faucet.solana.com, Base Sepolia ETH from
https://www.alchemy.com/faucets/base-sepolia, USDC on both test networks from
https://faucet.circle.com. Mainnet is opt-in per wallet with
`agent-pocket-money create --cluster mainnet` (see
[Choosing a cluster](#choosing-a-cluster)); it moves real money and has no
recovery. The wallet never funds itself.

A human can paste this repository link into an agent and the agent does the
rest. `agent-pocket-money install` copies only the skill (SKILL.md and its
references/) into the agent's skills root, prints every path it wrote, and prints
the next command to run.
`agent-pocket-money create` prints both addresses, the cluster and the policy
path, then stops while the limits are zero. On first run the agent asks the
human for the cluster (default and recommended: `testnet`), the mode and the
limits, then writes exactly those values into the policy and shows
`agent-pocket-money policy`.

An agent does not remember the flags. It reads SKILL.md and follows it. The skill
follows the agentskills.io spec, so an agent reads it natively.

The state home is `~/.agent-pocket-money`, overridable with
`AGENT_POCKET_MONEY_HOME`.

For one-off commands, `npx` works without a global install and is the default
before you install globally:

```sh
npx -y @magery-ai/agent-pocket-money@0.4.2 balance
```

Use the global install for `agent-pocket-money install` (it must write into the
agent's skills root) and for repeat use; `npx` re-resolves the package each
time.

## Not for

- Not a custodian. Keys live on disk at `~/.agent-pocket-money`.
- Not a boundary against a shell. A shell-capable agent can read the key file or rewrite the policy. The policy stops mistakes and prompt injection, not an attacker with shell.
- Windows is not supported by design: POSIX file modes and the single-writer lock have no honest equivalent on NTFS.

## Why not just use a wallet

- A wallet asks a human to hold value. This asks a human to set a limit.
- A wallet is built for a person at a screen. This is built for an agent in a loop.
- A wallet hides the machinery. This ships the source: no build step, ≤150 lines
  per file, exact dependency pins.

## Safety

- **Closed by default.** Every limit is zero until the human sets a limit.
- **Read-only by design.** `policy.json` is `0444` so nothing changes it by
  accident, and no command rewrites a limit for you. An agent changes a limit
  only when you state the value; `policy` shows the result.
- **Deterministic guard.** `maxPerSend` and `maxPerDay`, per network and asset,
  in native units. No oracle, no USD value, no hidden rule.
- **Approval in `confirm` mode.** One exact recipient and amount, one use.
  Nothing is signed before the approval exists.
- **Allowlist from history.** In `allowlist` mode the agent pays on its own only
  to a payee the ledger already shows; the first payment to a new one still needs
  the code. A payee becomes known once a payment to it is signed (not failed,
  expired or revoked), even if the outcome stays open; the same payee is allowed
  for every asset on that cluster and network. `revoke <address>` takes one back, and
  it reaches an x402 payment the seller never answered as well as a send.
  The side-by-side table is under [What you get](#what-you-get).
- **Signed before broadcast.** The signed row is durable in the ledger before
  the network sees it. Every retry re-broadcasts the identical bytes.
- **No silent retry.** An unknown outcome is reported as unknown; the reserved
  row is resolved on the next write (`send`, `approve` or `cancel`), or read
  with `status` (which writes nothing).
- **No backup.** The key files are the only copy. Losing them loses the funds;
  `create` says so. `export --network <net> --out <path>` copies one key to a
  `0600` file you choose, and the hex never passes through the agent. There is no
  seed phrase and no recovery, and `export` does not back up the policy or the
  ledger.

`confirm` is the default when the policy is created. There is no `confirmAbove`
threshold.

The honest limit: the policy protects against mistakes and prompt injection,
not against a malicious agent with shell access. A shell-capable process can
read the key file or rewrite the policy. That is deterrence, not a boundary. The
small balance is the real control.

Found a problem? Report it as described in [SECURITY.md](SECURITY.md).

## Commands

| Command | What it does |
|---|---|
| `agent-pocket-money create` | Create both keys, a closed `confirm` policy, and an empty ledger. `--cluster mainnet` opts in with a typed terminal confirmation; `create` refuses to change an existing policy's cluster. |
| `agent-pocket-money import` | Import one network's private key from a `0600` file; creates the closed policy and ledger if absent. |
| `agent-pocket-money export` | Copy one network's key to a new `0600` file at `--out`, for the human to store. Prints a path and an address, never the key; refuses an `--out` that exists or sits inside the wallet. |
| `agent-pocket-money balance` | Show on-chain balances and today's remaining limits. |
| `agent-pocket-money receive` | Show the receive address for `--network`. |
| `agent-pocket-money send` | Send under the policy; creates an approval request in `confirm` mode. An identical send reuses it: `existing request reused` when unapproved, `already approved; run send --request <id>` when approved. `--dry-run` quotes without signing (see [How spending works](#how-spending-works)). |
| `agent-pocket-money pay <url>` | Pay an x402 endpoint that answers `402 Payment Required` with a USDC price. Same mode, same limits, same ledger as `send`: `confirm` asks for a code, `allowlist` asks once per payee, `auto` pays inside the caps, and a refusal is `14` with nothing signed. `--method GET\|POST`, `--body <text>` (POST only), `--json`. `pay --request <id>` spends an approval. |
| `agent-pocket-money approve <id>` | The only interactive command: type the amount to approve a request. |
| `agent-pocket-money cancel <id>` | Cancel one pending approval request; signs nothing. |
| `agent-pocket-money pending` | List open approval requests. It never writes a live request; expired files are unlinked lazily, which is the only filesystem effect. |
| `agent-pocket-money policy` | Show the policy path, mode, limits, remaining budget, and exact keys. |
| `agent-pocket-money revoke <address>` | Append a `revoked` row for every open payment to that payee on the active cluster — a `signed` send or an unanswered `x402` one — so `allowlist` treats it as new again. Settled, failed and expired rows are untouched; nothing is signed or broadcast, and each closed send's hash is printed for `status`. |
| `agent-pocket-money history` | Show ledger rows from the active cluster, oldest first; `--all-clusters` shows both with a cluster column; `--unresolved` shows only open `signed` rows. |
| `agent-pocket-money status <hash>` | Ask the chain about one transaction. Writes nothing. |
| `agent-pocket-money install --agent <name>` | Copy the skill into an agent's skills root. |
| `agent-pocket-money uninstall --agent <name>` | Remove only the files `agent-pocket-money install` wrote. |

Approval request ids are ULIDs: 26 characters, uppercase, for example `01M9PXX2WRKSH7EV56HREYDRY5`. Copy the id from the `send` output.

`--json` is available on `balance`, `history`, `status`, `send`, `pay`, `cancel`,
`pending`, `policy`, `revoke` and `export` for machine-readable output with stable
field names; human output stays the default.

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
| `12` | Approval request unusable: expired, unknown, used, terms changed, or from the other cluster |
| `13` | Too many open approval requests (limit 10); clear one or wait for expiry |
| `14` | `pay`: the seller's offer is not one this wallet pays (network, asset, scheme, zero price, redirect); nothing signed |

`11` and `12` were added instead of renumbering `0`–`10`, so an agent that
already learned the table does not have to relearn it. `11` means "show the
human the id and terms". `12` means "start over with a new request", never "fix
the flags".

`13` is a fixed resource bound, not a policy field. Run
`agent-pocket-money pending`, then `agent-pocket-money cancel <id>` for requests
you no longer want, or wait for expiry.

`14` is `pay` only, and it never crosses a signature. It means the offer itself is
unpayable here, so nothing was signed and nothing was paid; the reason is in the
message and in `error.detail.reasons`. A `402` that comes back *after* the payment
header was sent is not a refusal — that is `5`, an outcome this tool cannot see.

## Platforms

| Platform | Architecture | Status |
|---|---|---|
| Linux | x64, arm64 | supported |
| macOS | arm64, x64 | supported |
| Windows | any | not supported |

Node.js 22 and 24 are the supported versions.

Windows is an explicit non-goal: POSIX file modes (`0600`/`0444`) and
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
- Every file under `src/` and `bin/` is at most 150 lines. The largest is
  exactly 150.
- Exact dependency pins, no ranges. Four runtime dependencies in total.
- The x402 client is written here, not imported: no x402 SDK, no schema library, no
  build step. `viem` signs the typed data and `@solana/kit` builds the transaction,
  and the signed authorization is never written to disk or printed — the ledger keeps
  the terms of a payment, never the instrument that spends it.
- The ledger is append-only, and every signed transaction is durable before it
  is broadcast.

## License

The skill is MIT. The ClawHub card may show `MIT-0` because the platform
hardcodes that label; the repository `LICENSE` is authoritative.
