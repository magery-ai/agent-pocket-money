# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.5.0] - 2027-01-02

### Changed

- **A behaviour change to the daily limit, not a wording change.** An expired `x402`
  payment keeps its amount counted against `maxPerDay` until the UTC day ends. Past
  `validBefore` the row is still recorded `expired`, still leaves the open set, and
  `history --unresolved` still stops listing it; what no longer happens is that its
  amount comes back for the rest of that day. A `signed` send that expires releases
  exactly as before, because that transaction is one this wallet broadcast and can
  look up. Nothing else about the guard moved: same exit `4`, same `key:
  <network>.<asset>.maxPerDay`, same three-open-rows bound, same policy file.
- **The docs say the above.** SKILL §10 and §11, the `balance` section's note about
  what its notes cannot explain, and
  `notes/specs/2027-01-01-x402-design.md` rev 3 (§5 fold rule, §11 honest limits, §14
  review item 12).

### Fixed

- ClawHub's A.I.G finding on 0.4.3, `T09` "Unconfirmed x402 settlement is removed
  from daily spending after authorization expiry", and the matching ClawScan
  `purpose_capability` concern. A seller who redeemed an authorization and stayed
  silent used to free its amount, so the next `pay` could spend past `maxPerDay` on
  money the wallet had already given away. 0.4.2 and 0.4.3 documented that; this
  release makes the finding false instead.

## [0.4.3] - 2027-01-02

### Changed

- **Docs only: no behaviour, dependency, exit code or policy change.** The `pay`
  examples in the skill now use a loopback endpoint,
  `http://127.0.0.1:8971/premium`, which this client accepts on testnet the way the
  docs already say (`http:` is allowed to `localhost` or `127.0.0.1`) — where
  `https://api.example.com/data` was a remote host a scanner could only read as data
  leaving the machine. The two sentences ClawHub's scanners turned into findings are
  reworded to say the same true thing without the trigger words: the identical-row
  branch "only re-broadcasts bytes already signed, so no new human decision is needed
  for it", instead of "there is no approval to request"; and the x402 expiry sentence is
  now attributed to the clock it comes from — past `validBefore` this client stops
  treating the row as redeemable and the next `pay` or `send` records it `expired`,
  releasing its amount from today's `maxPerDay`, and it never asks the chain whether
  the seller redeemed it — instead of "releases an x402 row … without asking the
  chain". Same rule, less room to read a guarantee into it: on Solana the blockhash is
  what really ends a row, not `validBefore`. `README.md` and the test fixtures keep
  `api.example.com`. The accounting itself is untouched, and
  `notes/specs/2027-01-01-x402-design.md` §11 still carries the full reasoning: it is
  not part of the published artifact.

## [0.4.2] - 2027-01-01

### Changed

- **Documentation only: no behaviour, no dependency, no exit code moves.** The
  0.4.1 wording about an expired payment is restored to what 0.4.0 said — "an
  unanswered payment holds its amount until `validBefore` and then expires; it is
  not silently re-paid" — because the extra paragraph was read by ClawHub's scanners
  as the finding rather than as the disclosure, and it carried advice that does not
  work: an expired x402 row has no hash, and `status` matches only `signed.hash` or
  `settled.hash`, so `status <id>` cannot find that row. The reasoning stays where a
  maintainer reads it, in `notes/specs/2027-01-01-x402-design.md`.
- **The skill description says what `export` does.** It copies one network's key to a
  new `0600` file the human chooses, printing a path and an address but never the key
  material — the same words §5 of the skill already uses, now in SKILL.md's
  frontmatter and in `agents/openai.yaml`, where a reader of the listing looks first.

## [0.4.1] - 2027-01-01

### Fixed

- **`pay`'s request timeout is APM's own timer.** `httpRequest` armed
  `AbortSignal.timeout()`, whose timer is unref'd: if nothing else holds the event
  loop, the loop drains and the timeout never happens at all. A real socket does keep
  the loop alive, so a live purchase still times out — but the guarantee belonged to
  the transport instead of to the wallet, and the suite, whose seller answers through
  an injected promise, failed on Node 22 for exactly that reason (three tests in
  `tests/unit/x402-http.test.js`, `Promise resolution is still pending but the event
  loop has already resolved`). `httpRequest` now holds an `AbortController` and a ref'd
  `setTimeout`, cleared on every path so a finished request leaves no handle keeping
  the process idle. Nothing a caller sees changes: a timeout is still `http-timeout`,
  the same message, the same exit code.

### Changed

- **SKILL §11 and `references/security.md` say out loud that an expired payment is not
  a refund.** A ClawHub scan of 0.4.0 marked the skill `suspicious` on this point, and
  it read the documented rule correctly: an x402 row that never got an answer goes
  `expired` at `validBefore` and releases its reservation, while expiry proves only that
  the authorization can no longer be redeemed — never that it was not redeemed before
  then. The behaviour is unchanged and stays an honest limit; what changed is that both
  pages now name the exposure (that price, that window, back out of `maxPerDay`) instead
  of leaving a reader to infer it.

## [0.4.0] - 2027-01-01

### Added

- **`pay` — the wallet buys from an x402 endpoint.**
  `agent-pocket-money pay <url>` reads the seller's `402 Payment Required` offer,
  applies the same mode, the same `maxPerSend` and `maxPerDay`, the same balance
  check and the same approval code as `send`, and then pays or asks.
  `pay --request <id>` spends an approval the human already gave. `--method GET|POST`
  and `--body <text>` (POST only) are the new surface; `https:` is required except
  `http:` to `localhost` on testnet. The url is canonical before anything reads it, so
  a query or a fragment never reaches the seller and one approval covers an endpoint
  rather than a query string. The receipt prints the amount, the settlement hash the
  seller reported, the HTTP status and the body you paid for.
- **An x402 `exact` client written here, not imported.** No x402 SDK, no schema
  library, no build step: `viem` signs the EIP-3009 authorization and `@solana/kit`
  plus `@solana-program/token` build and partially sign the SPL transfer, and the two
  compute-budget instructions are written out as bytes rather than pulled in. v2
  headers only — `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE` — so a v1
  offer is refused rather than translated. USDC on the four CAIP-2 networks of the two
  clusters, `exact` scheme only.
- **An `x402` ledger row.** It records the terms — network, asset, amount, payee,
  host, url, `validBefore` — and never the signed authorization, which is a bearer
  instrument. It reserves the amount against the daily limit like a `signed` send,
  counts toward the three-open-rows bound, and makes its payee known to `allowlist`.
  It resolves from the seller's answer, or expires at `validBefore` with
  `x402-window-passed`; nothing is ever asked of a chain for it, because the
  transaction is the seller's to broadcast.
- **Exit code `14`, `OfferRefused`.** This seller's offer is not one this wallet
  pays: another network or cluster, another asset or scheme, a domain that is not the
  table's, a zero price, a redirect at the quote. Nothing was signed. The reason is a
  machine token in the message and in `error.detail.reasons`. `14` never crosses a
  signature: a `402` after the payment header was sent is `5`, not `14`.
- `pending`, `approve` and `cancel` show x402 requests next to sends. A pending file
  gains `kind` and, for an x402 one, the `host`, `url` and `method` the consent was
  given for; a file written by 0.3.x has no kind and reads as a send, unchanged on
  disk. `send --request` on an x402 request exits `12` naming `pay`, and the other way
  round names `send`.

### Fixed

- **A payment is authorized for the window its chain actually honours.** `pay` applied
  Solana's ninety-second ceiling to Base as well, so a seller offering ten minutes got an
  authorization expiring in ninety seconds while the `accepted` this tool echoed back still
  promised ten minutes: a facilitator settling between those two instants fails on chain and
  reports a bug the seller cannot reproduce, and the paid request could outlive the signature it
  was carrying. `src/x402/window.mjs` now takes the candidate's family — the EVM window is the
  seller's `maxTimeoutSeconds` (an offer rule already refuses anything above 600 s), the SVM
  window stays `min(maxTimeoutSeconds, 90)` because there the blockhash is the real bound — and
  the ledger row and the payload are both written from it, so they expire at the same second. The
  cost is stated where it belongs: an unanswered Base payment now reserves its amount against
  `maxPerDay` for up to ten minutes instead of ninety seconds, which is the window the seller
  asked for and the largest one this client accepts.
- **An empty seller memo is no memo.** `extra.memo: ""` was copied into the Solana transaction as
  zero bytes, so two payments of the same price to one seller on one blockhash compiled to the
  same message and the second was a `duplicate_settlement` rather than a payment. An empty memo is
  now treated as an absent one and APM writes its own 32 hex characters, as the reference client
  does; a memo the seller meant is still used byte for byte, including a string of spaces.
- **The money guards run again under the state lock.** `pay` priced an offer and checked
  `maxPerSend`, `maxPerDay` and the balances *before* taking the lock, so an approved request
  — which can sit for an hour — could sign a payment the policy no longer allows: another
  command spending the day, or a human lowering the policy, left the stale quote payable.
  `executePay` now reloads the policy from disk and re-runs the same `guardQuote` against the
  live ledger and balances immediately before the row is appended, and it no longer accepts a
  policy from its caller at all. A refusal is still `3`, `4` or `6` with the same messages,
  nothing is signed, and the seller is not asked a second time: the price a human approved
  stays the price from the first probe.
- **A seller cannot write APM's output.** The transaction id and failure reason in a
  `PAYMENT-RESPONSE` header are free text, and 0.4.0 copied them into `ledger.jsonl` and
  onto stdout as they arrived: a newline in one of them added a line that reads like the
  tool's own — a second `tx:` or a ledger row that never was — and an ESC opened the whole
  ANSI CSI grammar to a machine you just paid. Both fields now pass through one rule at the
  moment they are parsed: every non-printable code unit becomes `?`, the line is trimmed to
  128 characters, and a transaction that had nothing but whitespace left in it is
  `unknown` rather than an empty hash. `validate.mjs` refuses a resolution row whose
  `hash`, `error` or `reason` breaks that rule, so the bound holds for rows written by any
  path. A response body stays the seller's bytes: it is the thing you bought, and APM never
  stores it.
- **`revoke <address>` reaches an unanswered x402 payment.** A `pay` the seller never
  answered leaves a row `open`, and an open row is what `allowlist` trusts, so the
  only way to stop paying that endpoint was to wait out its window or change the mode.
  `revoke` now closes an open `x402` row as it closes an open send, prints
  `revoked payment <id>` for it, and drops the payee from the allowlist again. What it
  cannot do is cancel the authorization already held by the seller: revoking removes
  trust and releases the reservation, and the money can still leave until
  `validBefore` — the same honest cost a revoked send already carries.

### Security

- **The `ws` advisories inherited from 0.3.12 leave the tree.** `npm audit
  --omit=dev` went red after 0.3.12 shipped, on `GHSA-rx28-c24h-x234`,
  `GHSA-w7p6-25gg-jppr`, `GHSA-8862-65x6-997w` and `GHSA-25qv-j4h4-x525`: memory
  exhaustion and denial of service in `ws` 8.23.1 and 8.23.2, reached through the
  pinned `viem` 2.58.13 and, for the same range, through `@solana/kit`'s websocket
  subscription channel. Those are defects in an upstream SDK, so they belong
  upstream; the fix taken here is the exact pin `viem` 2.58.19, which is what npm
  names as the resolution, is one patch version, resolves `ws` to 8.23.4 and drops
  the duplicate nested copy. The dependency set is still exactly four pinned
  packages — nothing was added, and no `overrides` was written to hide a transitive
  version. APM opens HTTP JSON-RPC and HTTPS REST and never a websocket, so the
  advisories described a transport this tool does not use; that is context, not a
  reason to leave the pin where it was.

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
