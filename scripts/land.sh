#!/usr/bin/env bash
# Lands the worktree you are in: agent-hooks' land.sh, whose header says how
# landings queue and batch, checked by scripts/land-checks.sh. It runs the
# primary checkout's copy, so landings sharing a queue run one version, or the
# worktree's own where the primary checkout has none.
#
#   scripts/land.sh [--onto <branch>] [--alone] [--keep] [--no-push]
#
# LANDING=1 tells the pre-push hook to leave out its types and lint: the
# session chose its checks before landing.
for root in "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")" "$(git rev-parse --show-toplevel)"; do
  land="$root/node_modules/@instrument-org/agent-hooks/land.sh"
  [[ -f "$land" ]] && LANDING=1 exec bash "$land" "$@"
done
echo "land: agent-hooks is not installed; run pnpm install" >&2
exit 1
