#!/usr/bin/env bash
# Runs agent-hooks' Stop pass (format, lint fix, knip, vitest related) once a
# machine-wide slot is free: at most two sessions check at once. A session that
# waits past the limit skips this pass; its edits stay in the ledger, so its next
# Stop checks them.
set -uo pipefail
# From this file's own place: the session's folder may be a stranger's checkout.
repo=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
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
node "$repo/node_modules/@instrument-org/agent-hooks/format.mjs"
