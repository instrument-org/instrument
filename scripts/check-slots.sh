# shellcheck shell=bash
# Sourced, not run. Bounds how many heavy checks (type-aware lint, types, knip,
# tests) run at once across every checkout and worktree of this repo, since each
# one alone can take several cores and a dozen sessions stopping together starve
# the machine.
#
#   take_check_slot <name> <slots> [<max-wait-seconds>]  # returns 1 on timeout
#   try_check_slot <name> <slots>                         # returns 1 when all are held
#   release_check_slot
#
# A slot is a directory under the shared git dir holding the taker's pid; one
# whose process is gone is taken over. Taking a slot releases it on exit. Every
# take or timeout appends `<time> <name> <outcome> <seconds waited>` to
# check-slots/log, which the agent-load follow-up reads; a caller of
# try_check_slot writes its own line with check_slot_log.

check_slot_dir=
check_slot_waited=0

check_slot_holder() {
  cat "$1/pid" 2> /dev/null || true
}

check_slot_root() {
  echo "$(git rev-parse --path-format=absolute --git-common-dir)/check-slots"
}

check_slot_log() {
  echo "$(date +%FT%T) $*" >> "$(check_slot_root)/log"
}

try_check_slot() {
  local name=$1 slots=$2 root slot holder i
  root=$(check_slot_root)
  mkdir -p "$root"
  for ((i = 0; i < slots; i++)); do
    slot="$root/$name.$i"
    if mkdir "$slot" 2> /dev/null; then
      echo $$ > "$slot/pid"
      check_slot_dir=$slot
      trap release_check_slot EXIT
      trap 'exit 143' TERM INT HUP
      return 0
    fi
    holder=$(check_slot_holder "$slot")
    # An empty pid is a taker between mkdir and its write; leave it be.
    if [[ -n "$holder" ]] && ! kill -0 "$holder" 2> /dev/null; then
      mv "$slot" "$slot.stale.$$" 2> /dev/null && rm -rf "$slot.stale.$$"
    fi
  done
  return 1
}

take_check_slot() {
  local name=$1 slots=$2 max_wait=${3:-0} announced=false
  check_slot_waited=0
  while true; do
    if try_check_slot "$name" "$slots"; then
      check_slot_log "$name took $check_slot_waited"
      return 0
    fi
    if ((max_wait > 0 && check_slot_waited >= max_wait)); then
      check_slot_log "$name gave-up $check_slot_waited"
      return 1
    fi
    if [[ "$announced" == false ]]; then
      echo "waiting for a $name slot, held by pid(s): $(cat "$(check_slot_root)/$name".*/pid 2> /dev/null | tr '\n' ' ')" >&2
      announced=true
    fi
    sleep 3
    check_slot_waited=$((check_slot_waited + 3))
  done
}

release_check_slot() {
  if [[ -n "$check_slot_dir" && "$(check_slot_holder "$check_slot_dir")" == "$$" ]]; then
    rm -rf "$check_slot_dir"
  fi
  check_slot_dir=
}
