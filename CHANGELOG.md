# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.12] - 2026-12-30

### Added

- **`revoke <address>` takes a payee out of the `allowlist`.** In `allowlist` mode
  trust comes from the ledger, and an `open` row keeps a payee known forever: an
  unknown outcome, or a Base transaction stuck on a borrowed nonce, is enough.
  `revoke` appends one `revoked` resolution row per open signed row for that
  canonical address on the active cluster, under the same state lock, so
  `knownPayees` drops the payee and the next payment asks for a code again. Rows
  that already settled, failed or expired are left exactly as they are: the ledger
  is append-only and its history is evidence. Nothing is signed or broadcast, and no
  money comes back. With no matching open row it exits `2` and appends nothing.
  `--network` narrows the match to one chain's address form; without it the address is
  canonicalized on whichever chain accepts it, and a form neither accepts is a usage
  error naming both. `--json` prints `{cluster, network, to, revoked, ids}`. A revoked
  row leaves the open set, so it releases that send's reservation against `maxPerDay`
  and stops counting toward the three open rows, and the human output keeps the
  transaction hash, because the tool never asks the chain about that row again.
- **`export --network <net> --out <path>` copies one key to a new `0600` file.** A
  wallet had no way to leave the machine except reading the key file directly, which
  puts the private key in an agent's context. `export` copies it with the same atomic
  writer `create` and `import` use, prints only the destination path and the derived
  address, and never returns or logs the hex. An `--out` that already exists is
  refused, symlink included, and an `--out` inside the state home or inside the
  wallet's keys directory is refused even when that directory is a symlink elsewhere;
  a destination that cannot be written is a usage error naming the path. There is no
  `--force`, and missing parent directories of `--out` are created at `0700`. The source
  is not modified, chmodded or deleted. A 0.2.x legacy testnet key exports from where it
  lives. It is a copy, not a backup system: there
  is still no seed phrase, no recovery, and the policy and ledger are not exported.

### Changed

- **`revoked` is a ledger resolution type.** `validateRow` accepts a `resolution`
  row of type `revoked` with the same fields as `expired`, `ref` and `reason`, and no
  chain fields — unlike `settled`, which carries a `hash`, or `failed`, which carries
  an `error`; `fold` resolves the row it refers to and drops it from the open set, and
  `knownPayees` treats a revoked payee as unknown again. No existing row shape
  changed, and nothing written by an earlier version reads differently.
- **The docs name both commands where they denied them.** `SECURITY.md` item 3 said
  "no password, no backup, no export and no recovery", and the skill's §4 and §11
  and the README's "No backup" bullet said there is no backup command; those lines
  now describe what `export` does and what it does not do. `allowlist` wording in
  the skill, the README and `SECURITY.md` includes a revoked row alongside failed
  and expired ones. `--help`, the skill's §7 and the README's Commands table list
  `export` after `import` and `revoke` after `policy`, in the order the commands
  appear in `--help`.

## [0.3.11] - 2026-12-29

### Changed

- **The skill description names the install and uninstall commands.** A scanner
  read "uninstall --agent" as an undocumented action inside a wallet skill; §1
  and §13 now say the CLI copies this skill into an agent's skills root and
  removes exactly the three files it wrote. The dry-run paragraph no longer
  says "without asking": an open identical row is re-broadcast and exits `5`
  because nothing new is signed.

## [0.3.10] - 2026-12-29

### Fixed

- **`send --json` reports the policy mode in `allowlist` mode.** A send that
  signs and the request created for a new payee both carry
  `"mode":"allowlist"`; `confirm` and `auto` are unchanged. The human output
  is unchanged.
- **`policy --json` includes the payee count.** `payees` appears in
  `allowlist` mode only, as it already did in the human block.
- **`send --dry-run` answers the approval question.** The quote gains an
  `approval` line and JSON field: `every-payment` in `confirm`,
  `new-payee` for a first payment in `allowlist`, `none` otherwise.
- **The request is credited to Hashnode.**

### Build

- The public mirror now ships `tests/`, `tsconfig.json`, `scripts/` and
  `ci.yml`, so `npm test` and `npm run typecheck` run there; the publish
  helpers work under a symlinked temp directory on macOS, and the secret scan
  uses the gitleaks CLI instead of the licence-gated action.

## [0.3.9] - 2026-12-29

### Added

- **`allowlist` mode: pay new payees only after a code.** `mode` now takes
  `confirm`, `allowlist` or `auto`. `allowlist` behaves like `auto`, but only for
  payees already in the ledger for this cluster and network (a signed row that
  is not failed or expired); a first payment to a new payee creates the same
  single-use approval request and one-time code as `confirm` (exit `11`).
  `confirm` stays the default; existing `confirm` and `auto` policy files keep
  their behaviour. `policy` prints how many payees are known in `allowlist`
  mode. A payee enters the allowlist when the first payment is signed, even if
  its outcome stays open; a failed or expired resolution does not count, and the
  grant covers every asset on that cluster and network. Requested after a comment
  on Hashnode.

## [0.3.8] - 2026-12-25

### Changed

- **The demo is linked from the skill and the README nav.** SKILL.md §1 now
  points at the README demo
  (`https://github.com/magery-ai/agent-pocket-money#demo`), so the ClawHub card,
  which renders SKILL.md, shows where the demo is; the README nav row gained a
  `Demo` link to `#demo`. The `npx` examples pin 0.3.8.

- Pins: `skills/agent-pocket-money/SKILL.md` 3 occurrences and `README.md` 1
  occurrence move from `@0.3.7` to `@0.3.8`.

## [0.3.7] - 2026-12-25

### Added

- **A real chat demo in the README.** `assets/demo.gif` shows the agent
  installing agent-pocket-money, the human setting the limit in chat, the agent
  writing those limits into the policy, and the first payment settling on devnet:
  a 1200x700, 10 fps, 33.0 s GIF captured from a real 0.3.6 run at 76 columns,
  playing once. The `## Demo` section in README.md embeds it at 720 px.

### Changed

- The `npx` examples pin the new version.

## [0.3.6] - 2026-12-24

### Changed

- **The `create` and `policy` hints now match the consent rule.** `create`
  prints `mode:   confirm (closed until the limits are set)` and `to set a
  limit:` / `chmod 0644` / `write the JSON` / `chmod 0444`; `policy` prints
  `to change a limit, write the JSON at:` and `to write a limit:`. The old
  `for the human:` wording is gone. Docs quotes updated. No behaviour, exit
  code or policy format change.

## [0.3.5] - 2026-12-24

### Changed

- **The agent writes the policy limits the human names in chat.** SKILL.md §4/§9
  and the README Safety section now say: when the human states the limits (and
  mode or cluster, if they change), the agent writes exactly those values into
  `policy.json` (`chmod 0644`, write, `chmod 0444`) and shows
  `agent-pocket-money policy`; it never raises a limit or changes mode/cluster on
  its own initiative. The previous "the human does the edit" rule is removed.
  Docs only; no code or CLI output change.

## [0.3.4] - 2026-12-24

### Fixed

- **A settled Solana transaction no longer reads as `unknown`, and the 90-second
  expiry no longer releases a reservation for it.** `statusOf` now calls
  `getSignatureStatuses` with `{ searchTransactionHistory: true }`, so a
  signature older than the recent cache still reports `finalized` instead of
  `null`; `expired` is left for transactions that really never landed.
- **`send` no longer reports `unknown` when the transaction is already settled.**
  After broadcast it retries `statusOf` up to 3 times with a ~1s delay and
  returns `settled` (or `failed`) as soon as the chain answers; only three
  `unknown` answers in a row still exit `5`.

### Changed

- README: the "No silent retry" bullet no longer claims a `resolve` command;
  it says the reserved row is resolved on the next write (`send`, `approve` or
  `cancel`) or read with `status` (which writes nothing).
- README: the x402 cross-link section (`Paying for x402 APIs`) moved into the
  header nav; the tx-log Demo section was removed (a GIF demo replaces it).

### Docs

- New npm/skill pins at `0.3.4` in README and SKILL.md; the `send` outcome retry
  and the `statusOf` history search are the only behaviour changes.

## [0.3.3] - 2026-12-19

### Added

- Skill icon for the ClawHub card: `skills/agent-pocket-money/assets/icon.png`,
  declared in `skills/agent-pocket-money/agents/openai.yaml` (`icon_small`,
  `icon_large`). `install --agent` still copies the same three files.

### Changed

- Pinned `npx` examples in README.md and SKILL.md move to 0.3.3. No behaviour
  change.

## [0.3.2] - 2026-12-19

### Changed

- The ClawHub skill card carries a display name, "Agent Pocket Money:
  non-custodial wallet for AI agents"; npm and GitHub are bumped to the same
  version so the three names line up. The pinned npx examples in README.md and
  SKILL.md move to 0.3.2. No behaviour change.

## [0.3.1] - 2026-12-18

### Changed

- npm metadata: the keyword list now carries the buyer terms (x402, usdc,
  stablecoins, agentic-commerce, crypto-wallet) alongside the existing ones; the
  package description no longer says devnet-only and names the assets.
- The skill frontmatter description, which ClawHub shows as the skill summary,
  names the wallet, the assets and the testnet/mainnet choice. No behaviour
  change.

## [0.3.0] - 2026-12-15

### Added

- Mainnet support for Solana and Base, opt-in per wallet through the policy's
  `cluster` field. Testnet remains the default.

### Changed

- The policy schema gains a required `cluster` field; one shared limit block
  applies to whichever cluster is active.
- `create`, `import`, `balance`, `receive`, `send`, `status`, `policy` and
  `history` accept `--cluster`; it can only downgrade to testnet.
- Keys live under `keys/<cluster>/`, and the daily counter is per cluster.

Existing testnet policies and keys keep working: a policy without `cluster`
reads as testnet.

## [0.2.2] - 2026-12-15

### Changed

- The install section names the three copied files — `SKILL.md`,
  `references/security.md` and `references/exit-codes.md` — so the scanner can
  see exactly what is installed instead of reading an uninspected directory
  reference.
- `auto` mode is documented as opt-in and never the default, in section 1, the
  mode table and the mode rules.
- Uninstall moved to its own section at the end of the document, out of the
  install section.
- The pinned `npx` examples now name 0.2.2.

### Fixed

- Removed the "needs no approval" claim about `npx`: running third-party code
  is the host's execution decision, and installation is not preapproved.

## [0.2.1] - 2026-12-15

### Changed

- The skill's first-run path is `npx -y @magery-ai/agent-pocket-money@0.2.1`
  before a global install; the global install remains the path for
  `install --agent` and repeat use.
- The "pocket money, not a treasury" disclaimer appears once per file, as scope
  rather than prohibition.
- The skill frontmatter declares `license: MIT`, and the README explains why the
  ClawHub card may show `MIT-0`: the platform hardcodes that label, and the
  repository `LICENSE` is authoritative.

## [0.2.0] - 2026-12-15

### Added

- `send` prints a one-time code in `confirm` mode, and `approve <id> --code`
  completes the request in chat with no TTY. The code is a consent ritual, not
  a security boundary. The terminal amount prompt is unchanged.

### Changed

- The shipped skill and docs no longer pin their statements to a version
  number.

### Fixed

- The public `package.json` no longer references development scripts that are
  not published.

## [0.1.2] - 2026-12-14

### Added

- First-run onboarding questionnaire in the skill: the agent asks the human for
  the mode and the limits, then hands over the exact policy edit.

### Fixed

- `create` now prints the full policy-edit ritual (`chmod 0644`, edit the JSON,
  `chmod 0444`), matching the `policy` command.
- The README Quick start now points users to `npm config set prefix
  ~/.npm-global` on an EACCES error.

## [0.1.1] - 2026-12-14

### Added

- `send --dry-run` — a read-only quote that prints the terms, a real fee
  estimate and a guard verdict without signing, writing the ledger, or creating
  a pending file.

### Changed

- The README tagline is now "Pocket money for your AI agent", with the two
  spending modes stated in plain words.
- The README shows one payment as a chat transcript, and `auto` mode as its own
  short example.
- `npm install` no longer downloads the repository logo; the README image is
  served from GitHub.

### Fixed

- The README no longer claims a test suite, CI, or an API payment path that do
  not exist.

## [0.1.0] - 2026-12-13

### Added

- Two spending modes: `confirm`, with a typed single-use approval, and `auto`,
  inside per-send and per-day limits.
- A two-step approval flow with a 15-minute TTL; `send` never reads stdin.
- `install` and `uninstall` for copying the skill into an agent's skills root.
- `policy` and `pending` commands.
- `cancel <id>` to drop a pending approval request. It unlinks the request and
  signs nothing; an approval dies with the file. An expired id is refused with
  `12` rather than deleted, so "expired" always means one thing.

### Notes

- v0.1 is testnet-only. Do not put a large balance in it.
- There is no backup, export or restore in v0.1; the key files are the only
  copy.
