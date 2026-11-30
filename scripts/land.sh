#!/usr/bin/env bash
# Lands the worktree you are in: agent-hooks' land.sh, whose header says how
# landings queue and batch, checked by scripts/land-checks.sh. Run it from the
# worktree's own node_modules, which match its branch, or the primary
# checkout's when it has none yet.
#
#   scripts/land.sh [--onto <branch>] [--alone] [--keep] [--no-push]
for root in "$(git rev-parse --show-toplevel)" "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"; do
  land="$root/node_modules/@instrument-org/agent-hooks/land.sh"
  [[ -f "$land" ]] && exec bash "$land" "$@"
done
echo "land: agent-hooks is not installed; run pnpm install" >&2
exit 1
