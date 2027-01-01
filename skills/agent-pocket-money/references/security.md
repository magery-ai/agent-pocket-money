# Security notes

This page is the public threat model. It is the complete statement; there is no
unpublished version a reader is expected to consult.

## What the policy protects

- Mistakes: a wrong amount, a wrong asset, a daily budget that is already spent.
- Prompt injection: an address that arrives in text is not a reason to pay it.
- Accidents in `auto` mode: every send still passes `maxPerSend` and `maxPerDay`
  before anything is signed.

## What it does not protect

A same-user shell process can read the key files, rewrite the policy, or run
`agent-pocket-money` itself. The `0600` key mode and `0444` policy mode are
deterrence, not a boundary. The small balance is the real control. Say this
honestly.

## Keys

- Key files are `0600` and live under `$AGENT_POCKET_MONEY_HOME`
  (`~/.agent-pocket-money` by default). There is no password.
- Keys never appear in argv, environment variables, logs, or error messages. Do
  not add a `--private-key` flag and do not ask the human to paste a key into a
  command.
- `import` takes a file path, never a key literal. `create` refuses if a key
  exists; `import` refuses to overwrite.
- `export --network <net> --out <path>` copies one key to a `0600` file: it prints a
  path and an address, never the hex, refuses an `--out` that exists (symlink
  included), refuses one inside the state home or inside the wallet's keys directory
  even when that directory is a symlink elsewhere, and creates the parent directories
  it needs at `0700`. There is no `--force`. A copy is not tracked: nothing lists or
  revokes one, so the human deletes it.
- There is no backup system, no seed phrase and no recovery. The key files are the
  only copy. Losing them loses the funds. `export` is a copy you make; the policy
  file and the ledger are not exported.

## The ledger

`ledger.jsonl` contains signed, broadcastable transactions. Treat it as
sensitive as a key file: `0600`, never committed, never shared, never printed
raw. It is gitignored in the repository. An `x402` row is the exception on purpose:
it stores the terms of a payment and never the signed authorization, so a `pay` adds
nothing replayable to the file.

In `allowlist` mode this file is the allowlist, so removing a payee means appending
to it, not editing it: `revoke <address>` writes one `revoked` row per open payment to
that payee on the active cluster. It recalls nothing that already landed, and the
chain is never asked about a revoked row again — the command prints the hash so the
human can check it with `status <hash>`.

## Approvals

In `confirm` mode an approval is bound to one exact intent:

- `intentHash` covers network, asset, recipient and amount. For an x402 request it
  also covers `<METHOD> <canonical url>`, so a pay intent cannot collide with a send of
  the same terms and an approval cannot be spent on another endpoint.
- The approval is single-use and cannot be replayed for different terms.
- It cannot be pre-issued for an amount the agent fills in later.
- `agent-pocket-money approve` never signs and never broadcasts; it only marks
  the request.

If a request is expired, unknown, used, or its terms changed, the answer is exit
`12`: start over with a new request. Never patch the old one.

The pending request file is `0600` deterrence, not a boundary: a same-user
shell process can edit its terms between `approve` and `send --request`. The
small balance is the control.

## No silent retry

A transaction that may have reached the network is `unknown` (exit `5`), not
failed. Re-broadcast the identical bytes of the open row and read
`agent-pocket-money status <hash>`. Never build a fresh transaction while a
signed row is open.

## x402 payments

`pay` signs an EIP-3009 authorization or a partially signed SPL transfer and hands it
to the seller, who broadcasts it. That payload is a bearer instrument until its
`validBefore`: whoever holds it can spend it. It is never written and never printed —
not in `ledger.jsonl`, not in a pending request file, not in stdout, not in `--json`,
not in an error detail. The ledger row keeps the terms (network, asset, amount, payee,
host, url, expiry) and nothing replayable, which is why an x402 row has no transaction
hash of our own: we never submitted one.

- The consent is bound to a method, a canonical url and a price. A query or fragment is
  dropped before the seller is contacted, so a secret carried in a url cannot be echoed
  by a refusal or read out of a request file.
- The body is not a money term: two POSTs to one url are the same approval. A body is
  what you bought, not what you agreed to pay for.
- A redirect is refused instead of followed, at the quote and after the payment. A
  redirect changes who is being paid, and the human approved a host.
- A `settled` outcome is the seller's word; the hash is the one the seller reported. An
  unanswered payment stays open until `validBefore` and then expires — it is never sent
  a second time.
- Expiry is not proof the seller failed to collect. There is no chain answer for an x402
  row, because the seller broadcast the transaction, so an expired row releases its
  reservation and the amount counts as unspent today whether or not it was taken. A
  seller who redeems and stays silent gets that much of the daily cap back. The hold
  bounds the exposure to one price for one window; only the seller's answer settles it.
- The seller's settlement text is bounded before it is kept: non-printable characters
  become `?`, the line is trimmed, and 128 characters is the most APM stores or prints.
  A `PAYMENT-RESPONSE` header cannot smuggle a second `tx:` line into a receipt, a ledger
  row that `history` would replay as two rows, or an ANSI escape into your terminal. The
  response body is the exception, printed unchanged because it is what the payment bought,
  capped at 1 MiB and never written to the ledger.
