# Security Policy

## Supported versions

Security fixes land on the latest release. Upgrade with
`npm install -g @magery-ai/agent-pocket-money@latest`.

Testnet is the default; mainnet exists and is opt-in per wallet, and the choice
is recorded in the policy file. The wallet holds a small balance by design; the
limits are the control.

## Reporting a vulnerability

Report privately through GitHub Security Advisories:

https://github.com/magery-ai/agent-pocket-money/security/advisories/new

Do not open a public issue with reproduction details. If you cannot use the
advisory form, open an issue that asks for a private channel and contains no
vulnerability details.

Please include:

- the affected version (the npm version or `agent-pocket-money --version`),
- the command or configuration that triggers it,
- what an attacker gains — spend, key exposure, forged settlement, a policy
  bypass, or an approval that can be replayed for different terms,
- a minimal reproduction if you have one.

We aim to acknowledge within five business days and to agree a disclosure date
with you. This is a small project: that is a best-effort target, not an SLA.

## Scope

In scope: this package's code (`bin/`, `src/`, `skills/`) and the policy, ledger
and approval boundary. The wallet is deliberately small, so a loss bounded by
the policy caps and the wallet balance is the designed worst case, not a
vulnerability.

Out of scope: defects in the pinned upstream SDKs (report those upstream) — an
advisory against a pinned SDK or one of its transitive dependencies is filed
upstream, and the inherited `ws` advisories are recorded in the changelog and
cleared here by the exact `viem` pin; a
same-user shell process that can read the key files or rewrite the policy file;
and the documented limitations — Windows is unsupported, there is no
backup, and a stuck Base nonce is cleared manually.

## Threat model

This section is the complete threat model. It is not a summary of an
unpublished document.

1. **What the policy protects.** The policy guards against mistakes and prompt
   injection: a wrong amount, a wrong asset, a budget that is already spent, or
   an address that arrived in text. Every send is checked against `maxPerSend`
   and `maxPerDay` before anything is signed. The `allowlist` mode's payee list
   is read from the ledger, which lives under the same user, so it is deterrence
   like `0600` and `0444`, not a boundary. A payee enters the allowlist as soon as
   a payment to it is signed, even if the outcome stays open (a failed, expired or
   revoked resolution does not count), and the grant spans every asset on that
   cluster and network — it is not per-asset or time-limited.
   `agent-pocket-money revoke <address>` appends a `revoked` row for each open send to
   that payee on the active cluster; a payee still settled in the ledger stays known,
   and a revoke never reverses a transfer that already landed. A revoked row is not
   looked at on chain again — the command prints each transaction hash so you can
   check it yourself with `agent-pocket-money status <hash>`.
2. **What it does not protect.** It does not protect against a same-user shell
   process. Such a process can read the key files, rewrite the policy, or run
   the CLI itself. The `0600` key mode and `0444` policy mode are deterrence,
   not a boundary; the small balance is the real control.
3. **Keys.** Key files are `0600` and live under `$AGENT_POCKET_MONEY_HOME`
   (`~/.agent-pocket-money` by default). There is no password, no seed phrase and
   no recovery. Losing the key files loses the funds. `export --network <net>
   --out <path>` copies one key to a `0600` file at a path you choose — it prints
   a path and an address, never the key material, refuses a destination that
   already exists (including a symlink) and refuses one inside the wallet
   directory — including a keys directory that is a symlink elsewhere — and it never
   changes or removes the source. It creates the parent directories it needs, at
   `0700`. A relative `--out` is resolved against the current working directory. An exported key is a full
   spending capability in a plaintext file: store it where the wallet is stored
   and delete it when the copy is no longer needed.
4. **The ledger.** `ledger.jsonl` holds signed, broadcastable transactions.
   Treat it as sensitive as a key file: `0600`, never committed, never shared,
   never printed raw.
5. **Approvals.** In `confirm` mode an approval is bound to one exact intent,
   single-use, and cannot be replayed for different terms.
   `agent-pocket-money approve` never signs and never broadcasts; it only marks
   the request. The pending request file is `0600` deterrence, not a boundary: a
   same-user shell process can edit its terms between `approve` and
   `send --request`. The small balance is the control.
6. **No silent retry.** An outcome that may have reached the network is
   reported as unknown (exit `5`), never as failure. The wallet re-broadcasts
   the identical bytes of the open row; it never rebuilds a transaction while a
   signed row is open.
7. **x402 payments.** A signed x402 authorization is a bearer instrument: whoever
   holds it can spend it until its `validBefore`. It is never stored and never
   printed — not in `ledger.jsonl`, not in a pending request file, not in stdout,
   not in `--json`, not in an error message. The ledger records the terms of the
   payment (network, asset, amount, payee, endpoint, expiry) and nothing that can
   be replayed. The seller broadcasts and pays the fee, so a `pay` reserves no fee
   and the daily limit counts the amount alone; an unanswered payment holds that
   amount until `validBefore` and then expires rather than being sent twice.

Keys are separate per cluster under `keys/<cluster>/<network>.key`, and a
testnet key is never used for mainnet. One shared limit block applies to
whichever cluster is active, with the daily total counted per cluster. A policy
without `cluster` is always read as testnet. An agent cannot promote itself to
mainnet: mainnet requires a human-written policy file or the typed
`create --cluster mainnet` confirmation at a terminal.

## Safe harbor

We will not pursue legal action for good-faith research that stays within the
scope above, avoids privacy violations and service disruption, and gives us
reasonable time to fix before disclosure. Test on testnet with your own wallet;
do not touch other users' funds.
