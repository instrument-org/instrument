#!/usr/bin/env bash
# Lands the worktree you are in on a branch, main unless told otherwise: brings
# the local branch up to its remote, rebases the worktree's branch onto it,
# checks what it changed, fast-forwards the branch in the checkout that has it,
# pushes it, then removes the worktree and its branch.
#
#   scripts/land.sh [--onto <branch>] [--alone] [--keep] [--no-push]
#
# Run from inside a linked worktree. The checks are scripts/land-checks.sh: the
# ones CI would fail on for what the branch changed, and what it prints before
# queuing (CI failing on the target, the Commits-to contracts of the commits
# whose lines the branch changes, the architecture docs that describe files it
# changes but left as they were).
#
# Landings take turns, one at a time across every worktree. The one whose turn
# it is takes the branches waiting behind it into its own landing: it puts their
# commits on top of its own, checks them all as one change, and lands them
# together, so three agents finishing at once pay for one round of checks, not
# three. A waiting landing whose branch went in that way reports it and cleans
# up as if it had landed itself. When a batch fails its checks or conflicts
# with the target, every branch in it lands alone instead, each checked on its
# own, so a failure only ever stops the branch that caused it. A branch whose
# commits conflict with the batch's stays out of it and lands alone, as does one
# that changes the lockfile or holds a merge. --alone keeps this branch out of
# batches either way.
#
# When the target moves during the checks it rebases and checks again, and it
# waits for another session's uncommitted edits to files the branch changes
# rather than touch them; those are that session's work, so never discard or
# stash them to get a landing through. The push takes every commit the local
# target holds, other sessions' included, and is never forced. --no-push lands
# locally without pushing. --keep leaves the worktree and branch in place after
# landing.
#
# It never waits or refuses over CI on the target: fix a failure this branch
# touches before landing, and name the rest in your report.
set -euo pipefail

keep=false
push=true
alone=false
target=main
while (($# > 0)); do
  case "$1" in
    --keep) keep=true ;;
    --no-push) push=false ;;
    --alone) alone=true ;;
    --onto)
      target=${2:-}
      [[ -n "$target" ]] || { echo "land: --onto needs a branch" >&2; exit 1; }
      shift
      ;;
    *)
      echo "usage: scripts/land.sh [--onto <branch>] [--alone] [--keep] [--no-push]" >&2
      exit 1
      ;;
  esac
  shift
done

fail() {
  echo "land: $1" >&2
  exit 1
}

worktree_root=$(git rev-parse --show-toplevel)
main_root=$(git worktree list --porcelain | sed -n '1s/^worktree //p')
# Where the target is checked out, which is the only place it can be
# fast-forwarded without leaving that checkout's files behind.
target_root=$(git worktree list --porcelain | awk -v ref="branch refs/heads/$target" '
  /^worktree /{root = substr($0, 10)} $0 == ref {print root; exit}')
[[ "$worktree_root" != "$main_root" ]] ||
  fail "run this from a linked worktree, not the primary checkout"
# The checks below name files from the repo's top, wherever this was run from.
cd "$worktree_root"
checks="$worktree_root/scripts/land-checks.sh"

# A worktree made with plain `git worktree add` has had no setup hook run.
if [[ ! -d "$worktree_root/node_modules" ]]; then
  echo "land: setting up $worktree_root first"
  bash "$main_root/.claude/hooks/worktree-setup.sh" "$worktree_root" > /dev/null
fi

branch=$(git branch --show-current)
[[ -n "$branch" ]] || fail "the worktree is on a detached HEAD; commit on a branch first"
[[ "$branch" != "$target" ]] || fail "this worktree is on $target itself; commit on a branch to land"
[[ -n "$target_root" ]] || fail "no checkout is on $target; check it out somewhere first"
# Untracked files count: removing the worktree once it lands deletes them.
uncommitted() {
  git -C "$worktree_root" status --porcelain --ignore-submodules=untracked
}
if [[ -n "$(uncommitted)" ]]; then
  echo "land: commit or drop the worktree's changes first, new files included:" >&2
  uncommitted >&2
  exit 1
fi
[[ -n "$(git diff --name-only "$target"...HEAD)" ]] ||
  fail "nothing on $branch that $target does not already have"

# What the branch's own changes touch, printed for its own agent before it
# joins the queue, since a branch that lands in another's batch runs no checks
# of its own.
"$checks" preview "$target" || true

# Changes no batch takes: a lockfile needs an install the landing's worktree
# has not had, and a merge cannot be picked onto another branch.
batchable() {
  local tip=$1
  [[ "$alone" == false ]] &&
    ! git diff --name-only "$target...$tip" | grep -qxE 'pnpm-lock\.yaml|pnpm-workspace\.yaml' &&
    [[ -z "$(git rev-list --merges "$target..$tip")" ]]
}

# The queue: one folder per waiting landing under the shared git dir, holding
# what another landing needs to take its branch into a batch. `claim` names the
# landing checking it in a batch, `result` what came of that, `holding` marks
# the landing whose turn it is, and `alone` one that no batch may take.
# This landing's own copy, which matches the land.sh running it.
source "$worktree_root/scripts/check-slots.sh"
queue="$(git rev-parse --path-format=absolute --git-common-dir)/land-queue"
mkdir -p "$queue"
entry="$queue/$(date +%s)-$$"
mkdir "$entry"
printf '%s\n' "$branch" > "$entry/branch"
printf '%s\n' "$target" > "$entry/target"
printf '%s\n' "$push" > "$entry/push"
git rev-parse HEAD > "$entry/tip"
batchable HEAD || touch "$entry/alone"
echo $$ > "$entry/pid"
on_exit() {
  release_check_slot
  rm -rf "$entry"
}
trap on_exit EXIT
trap 'exit 143' TERM INT HUP

# Whether a live landing has the queue entry in its batch.
claimed() {
  local holder
  read -r holder _ 2> /dev/null < "$1/claim" || return 1
  [[ -n "$holder" ]] && kill -0 "$holder" 2> /dev/null
}
result() {
  cat "$entry/result" 2> /dev/null || true
}

# Waits until either this landing's turn comes (returns holding the land slot)
# or another landing has taken this branch into its batch and finished
# (returns with a result). While a batch has it, the wait is that landing's.
wait_turn() {
  local waited=0 announced=false
  while true; do
    [[ -n "$(result)" ]] && return 0
    if ! claimed "$entry" && try_check_slot land 1; then
      trap on_exit EXIT
      # A batch may have taken or finished this branch between the look and
      # the take.
      if [[ -z "$(result)" ]] && ! claimed "$entry"; then
        check_slot_log "land took $waited"
        return 0
      fi
      release_check_slot
    fi
    if claimed "$entry"; then
      if [[ "$announced" != claimed ]]; then
        echo "land: $(cut -d' ' -f2 "$entry/claim" 2> /dev/null) is landing this branch in its batch"
        announced=claimed
      fi
    else
      if ((waited >= ${LAND_QUEUE_SECONDS:-1800})); then
        check_slot_log "land gave-up $waited"
        fail "another landing held the queue for ${waited}s; rerun once it finishes"
      fi
      if [[ "$announced" == false ]]; then
        echo "land: waiting for the landing ahead (pid $(cat "$(check_slot_root)"/land.*/pid 2> /dev/null | paste -sd' ' -))"
        announced=true
      fi
      waited=$((waited + ${LAND_POLL_SECONDS:-3}))
    fi
    sleep "${LAND_POLL_SECONDS:-3}"
  done
}

# Removes the worktree and its branch once its commits are on the target.
finish() {
  # A worktree Claude Code made for a subagent stays locked while the subagent
  # runs, and the harness removes it once the subagent is done.
  if [[ "$keep" == false ]] &&
    git worktree list --porcelain | grep -A5 -Fx "worktree $worktree_root" | grep -q '^locked'; then
    echo "land: $worktree_root is locked by the harness, which removes it later"
    keep=true
  fi

  # Files written while the checks ran are on no branch.
  if [[ "$keep" == false && -n "$(uncommitted)" ]]; then
    echo "land: kept $worktree_root, which has changes no commit holds:" >&2
    uncommitted >&2
    keep=true
  fi

  if [[ "$keep" == false ]]; then
    cd "$main_root"
    # --force because git refuses to remove a worktree holding a submodule
    # (registry/), clean or not; the branch is on the target by now.
    git worktree remove --force "$worktree_root"
    git branch --quiet -D "$branch"
    echo "land: removed $worktree_root and $branch"
  fi
  exit 0
}

# Another landing took this branch into its batch and landed it.
landed_in_batch() {
  local kind sha holder
  read -r kind sha holder <<< "$(result)"
  [[ "$kind" == alone ]] && return 1
  # The batch put this branch's commits on the target under new hashes.
  if git cherry "$target" "$(cat "$entry/tip")" | grep -q '^+'; then
    fail "$holder reported landing this branch, but $target lacks some of its commits; rerun"
  fi
  [[ "$kind" == landed ]] ||
    fail "landed on local $target in $holder's batch, but its push failed and the worktree was kept; fix what it printed, then run: git -C \"$target_root\" push origin $target"
  echo "land: landed in $holder's batch; $target is at $(git log -1 --format='%h %s' "$sha")"
  finish
}

wait_turn
if [[ -n "$(result)" ]]; then
  if ! landed_in_batch; then
    echo "land: the batch this branch was in failed; landing it alone"
    rm -f "$entry/result"
    wait_turn
  fi
fi
touch "$entry/holding"

# Moves the local target up to its remote. Two that each hold commits the other
# lacks are left for a person to merge.
sync_target() {
  git ls-remote --exit-code --heads origin "refs/heads/$target" > /dev/null || {
    (($? == 2)) && return 0
    fail "could not reach origin to check $target; --no-push lands locally"
  }
  git fetch --quiet origin "+refs/heads/$target:refs/remotes/origin/$target"
  git merge-base --is-ancestor "origin/$target" "$target" && return 0
  git merge-base --is-ancestor "$target" "origin/$target" ||
    fail "local $target and origin/$target have diverged; merge origin/$target in $target_root, then rerun"
  git -C "$target_root" merge --ff-only --quiet "origin/$target" ||
    fail "could not fast-forward $target to origin in $target_root; uncommitted edits there are another session's work, so never discard them"
  echo "land: brought local $target up to origin"
}
if [[ "$push" == true ]]; then
  sync_target
fi

# The queue entries this landing took into its batch, and the tip of its own
# commits without them.
batch=()
own_tip=

# Leaves every branch in the batch to land alone, and goes back to this
# branch's own commits on the target and checks them alone, in full.
dissolve_batch() {
  local member
  echo "land: $1; landing each branch alone, starting with $branch"
  for member in "${batch[@]}"; do
    (touch "$member/alone" && rm -f "$member/claim" && echo alone > "$member/result") 2> /dev/null || true
  done
  batch=()
  git reset --quiet --hard "$own_tip"
  rebase_onto_target
  check all
}

# The target may have moved since the worktree started; commits it already holds
# under other hashes drop out of the rebase. checked_base is the target commit
# the landing's checks run on.
rebase_onto_target() {
  checked_base=$(git rev-parse "$target")
  if ! git rebase --quiet "$checked_base"; then
    if ((${#batch[@]} > 0)); then
      git rebase --abort
      dissolve_batch "the batch conflicts with $target"
      return
    fi
    fail "rebasing $branch onto $target stopped on a conflict; resolve it in $worktree_root, git rebase --continue, then rerun"
  fi
  # A rebase moves registry/'s pin without checking it out, which would leave
  # the worktree reading as changed and refuse the next run.
  git submodule update --quiet --init
}
rebase_onto_target
own_tip=$(git rev-parse HEAD)
[[ -n "$(git diff --name-only "$target"...HEAD)" ]] ||
  fail "nothing on $branch that $target does not already have"
echo "land: $(git rev-list --count "$target"..HEAD) commit(s) on $branch"

# Takes the landings waiting in the queue into this one, oldest first, by
# picking their commits onto this branch.
take_batch() {
  local member pid tip picks names=
  [[ ! -e "$entry/alone" ]] || return 0
  for member in "$queue"/*/; do
    member=${member%/}
    ((${#batch[@]} < ${LAND_BATCH_MAX:-4})) || break
    [[ "$member" != "$entry" ]] || continue
    pid=$(cat "$member/pid" 2> /dev/null) || continue
    if ! kill -0 "$pid" 2> /dev/null; then
      rm -rf "$member"
      continue
    fi
    [[ ! -e "$member/alone" && ! -e "$member/holding" && ! -e "$member/result" ]] || continue
    ! claimed "$member" || continue
    [[ "$(cat "$member/target" 2> /dev/null)" == "$target" && "$(cat "$member/push" 2> /dev/null)" == "$push" ]] || continue
    tip=$(cat "$member/tip" 2> /dev/null) || continue
    batchable "$tip" || continue
    picks=$(git rev-list --reverse --right-only --cherry-pick --no-merges "HEAD...$tip")
    [[ -n "$picks" ]] || continue
    (echo "$$ $branch" > "$member/claim") 2> /dev/null || continue
    # shellcheck disable=SC2086
    if git cherry-pick --empty=drop $picks > /dev/null 2>&1; then
      batch+=("$member")
      names+=" $(cat "$member/branch")"
    else
      git cherry-pick --abort || true
      rm -f "$member/claim"
      echo "land: left $(cat "$member/branch") out of the batch; its commits conflict with it"
    fi
  done
  if ((${#batch[@]} > 0)); then
    echo "land: checking $branch together with:$names"
  fi
}
take_batch

# Runs one of land-checks.sh's checks over everything the landing holds. A batch
# that fails is dissolved and this branch checked alone, in full.
check() {
  local size=$((${#batch[@]} + 1))
  if "$checks" "$1" "$target"; then
    check_slot_log "land-checks pass $size"
    return 0
  fi
  check_slot_log "land-checks fail $size"
  ((size > 1)) || fail "the checks failed; fix what is printed above, then rerun"
  dissolve_batch "the batch failed its checks"
}
check all
changed=$(git diff --name-only "$target"...HEAD)

# Fast-forwarding refuses to update a file with uncommitted changes in the
# target checkout. Those are another session's edits, so wait for it to commit
# them; discarding or stashing them would throw its work away. The one
# exception is a file that differs from its commit only by oxfmt's output: a
# format hook that ran after the commit left it, and putting the commit back
# loses nothing. The wait gives up the land slot, so the landings queued
# behind this one go ahead meanwhile.
format_only() {
  local file=$1 formatted
  [[ -x "$target_root/node_modules/.bin/oxfmt" ]] || return 1
  formatted=$(git -C "$target_root" show "HEAD:$file" 2> /dev/null |
    (cd "$target_root" && node_modules/.bin/oxfmt --stdin-filepath "$file") 2> /dev/null) || return 1
  [[ "$formatted" == "$(cat "$target_root/$file")" ]]
}
wait_for_target() {
  local waited=0 updates blocking file left
  while true; do
    updates=$(git diff --name-only "$target" HEAD)
    [[ -n "$updates" ]] || break
    # shellcheck disable=SC2086
    blocking=$({
      git -C "$target_root" diff --name-only HEAD -- $updates
      git -C "$target_root" ls-files --others --exclude-standard -- $updates
    } | sort -u)
    left=
    while read -r file; do
      [[ -n "$file" ]] || continue
      if format_only "$file"; then
        git -C "$target_root" checkout --quiet HEAD -- "$file"
        echo "land: put back $file in $target_root, which differed from its commit only by formatting"
      else
        left+="$file"$'\n'
      fi
    done <<< "$blocking"
    [[ -z "$left" ]] && break
    if ((waited >= ${LAND_WAIT_SECONDS:-600})); then
      fail "another session still has uncommitted edits to files this branch changes, so $target was left alone. They are its work: never discard or stash them. Rerun once it commits them:
$left"
    fi
    if ((waited == 0)); then
      release_check_slot
      echo "land: waiting for another session to commit its edits in $target_root to:"
      sed '/^$/d; s/^/  /' <<< "$left"
    fi
    sleep 15
    waited=$((waited + 15))
  done
  if [[ -z "$check_slot_dir" ]]; then
    wait_turn
  fi
}

# The target keeps moving while the checks run, so rebase onto wherever it went and
# check again before fast-forwarding.
for attempt in 1 2 3 4 5 6; do
  wait_for_target
  if [[ "$push" == true ]]; then
    sync_target
  fi
  git -C "$target_root" merge --ff-only --quiet "$branch" 2> /dev/null && break
  ((attempt < 6)) || fail "$target kept moving under the landing; rerun"
  [[ "$(git rev-parse "$target")" != "$checked_base" ]] || continue
  moved=$(git diff --name-only "$checked_base" "$target")
  size=${#batch[@]}
  rebase_onto_target
  changed=$(git diff --name-only "$target"...HEAD)
  [[ -n "$changed" ]] || fail "$target already has everything on $branch"
  if ((${#batch[@]} < size)); then
    # Dissolving the batch checked this branch alone already.
    continue
  elif [[ -n "$(comm -12 <(sort <<< "$moved") <(sort <<< "$changed"))" ]]; then
    echo "land: $target moved and changed files this landing changes; checking again"
    check all
  else
    echo "land: $target moved; checking types again"
    check types
  fi
done
landed=$(git rev-parse "$target")
echo "land: $target is at $(git -C "$target_root" log -1 --format='%h %s')"

# Fast-forwarding moves the target checkout's lockfile, not its node_modules.
if grep -qx 'pnpm-lock.yaml' <<< "$changed"; then
  (cd "$target_root" && pnpm install --frozen-lockfile --reporter=silent)
  echo "land: installed the new lockfile in $target_root"
fi

# Tells each landing in the batch what came of it.
report_batch() {
  local member
  for member in "${batch[@]}"; do
    (echo "$1 $landed $branch" > "$member/result") 2> /dev/null || true
  done
}
if [[ "$push" == true ]]; then
  if ! git -C "$target_root" push --quiet origin "refs/heads/$target:refs/heads/$target"; then
    report_batch unpushed
    fail "landed on local $target, but the push failed and the worktree was kept; fix what it printed, then run: git -C \"$target_root\" push origin $target"
  fi
  echo "land: pushed $target"
fi
report_batch landed
release_check_slot
finish
