# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-13

### Added

- Two spending modes: `confirm`, with a typed single-use approval, and `auto`,
  inside per-send and per-day limits.
- `send --dry-run` — a read-only quote that prints the terms, a real fee
  estimate and a guard verdict without signing or writing the ledger.
- A two-step approval flow with a 15-minute TTL; `send` never reads stdin.
- `install` and `uninstall` for copying the skill into an agent's skills root.
- `policy` and `pending` commands.
- `cancel <id>` to drop a pending approval request. It unlinks the request and
  signs nothing; an approval dies with the file. An expired id is refused with
  `12` rather than deleted, so "expired" always means one thing.
- CI on Linux and macOS, Node.js 22 and 24.

### Notes

- v0.1 is testnet-only. Do not put a large balance in it.
- There is no backup, export or restore in v0.1; the key files are the only
  copy.
