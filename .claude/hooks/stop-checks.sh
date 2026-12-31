#!/usr/bin/env bash
# Runs agent-hooks' Stop pass (format, lint fix, knip, vitest related) once a
# machine-wide slot is free: at most two sessions check at once. A session that
# waits past the limit skips this pass; its edits stay in the ledger, so its next
# Stop checks them. One with no edits in the ledger ends before asking for a slot.
set -uo pipefail
# From this file's own place: the session's folder may be a stranger's checkout.
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
input=$(cat)

# A field of the hook's JSON input that holds an id or a name.
field() { grep -oE "\"$1\" *: *\"[^\"\\/]+\"" <<< "$input" | head -1 | sed -E 's/.*"([^"]+)"$/\1/'; }

# Whether agent-hooks has recorded no edit for this session or subagent, in the
# ledger its format.mjs keeps (sessionEditsFile). False when the input leaves
# which one in doubt.
nothing_edited() {
  local session agent id temp=${TMPDIR:-${TMP:-${TEMP:-/tmp}}} ids=()
  session=$(field session_id)
  agent=$(field agent_id)
  [[ -n "$session" ]] || return 1
  if [[ -n "$agent" ]]; then
    ids+=("$session.$agent")
  elif [[ "$input" == *'"agent_id"'* ]]; then
    return 1
  fi
  [[ -n "$agent" && "$(field hook_event_name)" == SubagentStop ]] || ids+=("$session")
  for id in "${ids[@]}"; do
    id="${temp%/}/instrument-agent-hooks/$id.txt"
    [[ -s "$id" || -s "$id.pending" ]] && return 1
  done
  return 0
}
nothing_edited && exit 0

# shellcheck source=/dev/null
source "$repo/node_modules/@instrument-org/agent-hooks/check-slots.sh"
# The slots are found from the folder this runs in, and the session's may be in
# no checkout, as the emptied folder a landing leaves is.
session_folder=$PWD
cd "$repo" || exit 0
take_check_slot stop-checks 2 "${STOP_CHECKS_WAIT_SECONDS:-420}" || {
  echo "stop-checks: no slot free after ${check_slot_waited}s; skipped, the next Stop checks these edits" >&2
  exit 0
}
cd "$session_folder" 2> /dev/null || true
node "$repo/node_modules/@instrument-org/agent-hooks/format.mjs" <<< "$input"
