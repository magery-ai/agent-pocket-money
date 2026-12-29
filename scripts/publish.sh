#!/usr/bin/env bash
# Publish mirror helper. Dry-run by default; --confirm writes. Human-triggered only.
set -euo pipefail

usage() {
  cat <<'EOF'
usage: publish.sh [--dry-run] [--confirm] [--source DIR] [--target DIR] [--help]

Copies the whitelist in scripts/publish-manifest.json into a mirror checkout.
Dry-run is the default and prints one "would copy:" line per file.
--confirm runs gitleaks, requires a clean target worktree, then writes.
--confirm is refused when CI is set.
EOF
}

die() { printf 'publish: %s\n' "$*" >&2; exit 1; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE="$(cd "$SCRIPT_DIR/.." && pwd)"
TARGET=""
CONFIRM=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) CONFIRM=0; shift ;;
    --confirm) CONFIRM=1; shift ;;
    --source|--target)
      [ "$#" -ge 2 ] || die "$1 requires a value"
      if [ "$1" = "--source" ]; then SOURCE="$2"; else TARGET="$2"; fi
      shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

abspath() {
  if [ -d "$1" ]; then (cd "$1" && pwd); return; fi
  local parent base
  parent="$(dirname "$1")"
  base="$(basename "$1")"
  [ -d "$parent" ] || return 1
  (cd "$parent" && printf '%s/%s\n' "$(pwd)" "$base")
}

SOURCE="$(abspath "$SOURCE")" || die "source does not exist: $SOURCE"
if [ -z "$TARGET" ]; then TARGET="${PUBLISH_TARGET:-$SOURCE/../agent-pocket-money}"; fi
TARGET="$(abspath "$TARGET")" || die "cannot resolve target: $TARGET"

case "$SOURCE/" in "$TARGET/"*) die "source and target overlap: $SOURCE / $TARGET" ;; esac
case "$TARGET/" in "$SOURCE/"*) die "source and target overlap: $SOURCE / $TARGET" ;; esac

if [ "$CONFIRM" -eq 1 ]; then
  [ -z "${CI:-}" ] || die "--confirm is human-triggered only (CI is set)"
  [ -d "$TARGET" ] || die "target does not exist: $TARGET"
  top="$(git -C "$TARGET" rev-parse --show-toplevel 2>/dev/null)" || die "target is not a git worktree: $TARGET"
  # Compare real paths: a symlinked temp dir (/var -> /private/var on macOS) is the
  # same worktree root under both names, and `abspath` only makes a path absolute.
  [ "$(cd "$top" && pwd -P)" = "$(cd "$TARGET" && pwd -P)" ] ||
    die "target is not the root of a git worktree: $TARGET"
  [ -z "$(git -C "$TARGET" status --porcelain)" ] || die "target has uncommitted changes: $TARGET"
  # The planner walks the working tree, not git, so a scratch file that is neither
  # committed nor forbidden would ship straight to a public repository.
  if git -C "$SOURCE" rev-parse --show-toplevel >/dev/null 2>&1; then
    [ -z "$(git -C "$SOURCE" status --porcelain)" ] ||
      die "source has uncommitted changes: $SOURCE"
  fi
fi

GITLEAKS="${GITLEAKS_BIN:-gitleaks}"
command -v "$GITLEAKS" >/dev/null 2>&1 || die "gitleaks not found: $GITLEAKS"
"$GITLEAKS" detect --source "$SOURCE" --redact --no-banner || die "gitleaks detected a problem"

args=(--source "$SOURCE" --target "$TARGET")
if [ "$CONFIRM" -eq 1 ]; then args+=(--confirm); fi
node "$SOURCE/scripts/publish-plan.mjs" "${args[@]}"
