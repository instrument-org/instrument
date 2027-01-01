#!/usr/bin/env bash
# Removes worktrees, each only when that loses no work:
#
#   scripts/remove-worktree.sh <path>...
#
# Git refuses to remove a worktree with a submodule checked out, as every one
# here has (registry/), unless it is forced, and forcing skips git's own check
# for uncommitted work. This makes the checks, then forces it. It refuses the
# primary checkout, a worktree something has locked (a running session's), one
# with uncommitted or untracked files or a rebase or merge under way, a detached
# HEAD on no branch or tag, and commits or stashes only its registry/ has.
# Ignored files (.tmp/, eval results) go with the folder. The worktree's branch
# goes too when main has all of it, and stays otherwise.
set -uo pipefail

(($# > 0)) || {
  echo "usage: scripts/remove-worktree.sh <path>..." >&2
  exit 1
}

refuse() {
  echo "remove-worktree: kept $1: $2" >&2
  return 1
}

remove() {
  local path=$1 top git_dir common_dir main_root changes branch state entry
  top=$(git -C "$path" rev-parse --show-toplevel 2> /dev/null) &&
    [[ "$(cd "$path" && pwd -P)" == "$top" ]] ||
    { refuse "$path" "not the top of a worktree"; return; }
  git_dir=$(git -C "$top" rev-parse --absolute-git-dir) || return
  common_dir=$(git -C "$top" rev-parse --path-format=absolute --git-common-dir) || return
  [[ "$git_dir" == "$common_dir/worktrees/"* ]] ||
    { refuse "$top" "a primary checkout, not a linked worktree"; return; }
  [[ ! -e "$git_dir/locked" ]] ||
    { refuse "$top" "locked ($(cat "$git_dir/locked"))"; return; }
  [[ "$(pwd -P)/" != "$top/"* ]] ||
    { refuse "$top" "this shell is inside it; run this from another folder"; return; }

  # A rebase or merge can hold uncommitted work aside (rebase.autoStash).
  for state in rebase-merge rebase-apply MERGE_HEAD; do
    [[ ! -e "$git_dir/$state" ]] ||
      { refuse "$top" "a rebase or merge is under way in it"; return; }
  done
  changes=$(git -C "$top" status --porcelain --untracked-files=normal --ignore-submodules=none) || return
  [[ -z "$changes" ]] ||
    { refuse "$top" "uncommitted or untracked files:"$'\n'"$changes"; return; }
  while IFS= read -r -d '' entry; do
    [[ "$entry" == [[:lower:]S]" "* && -e "$top/${entry:2}" ]] || continue
    refuse "$top" "git status skips ${entry:2} (assume-unchanged or skip-worktree), which may have edits"
    return
  done < <(git -C "$top" ls-files -v -z)
  # A submodule's repository is the worktree's own and goes with it.
  # shellcheck disable=SC2016
  changes=$(git -C "$top" submodule --quiet foreach --recursive \
    'git log --format="$displaypath %h %s" --exclude="refs/tags/*" --all --not --remotes') || return
  [[ -z "$changes" ]] ||
    { refuse "$top" "commits or stashes that are only in its submodule:"$'\n'"$changes"; return; }
  branch=$(git -C "$top" branch --show-current)
  if [[ -z "$branch" && -z "$(git -C "$top" for-each-ref --count=1 --contains HEAD refs/heads refs/remotes refs/tags)" ]]; then
    refuse "$top" "its commits are on no branch; keep them with: git branch <name> $(git -C "$top" rev-parse HEAD)"
    return
  fi

  main_root=$(git -C "$top" worktree list --porcelain | sed -n '1s/^worktree //p')
  git -C "$main_root" worktree remove --force "$top" || return
  if [[ -z "$branch" || "$branch" == main ]]; then
    echo "remove-worktree: removed $top"
  elif ! git -C "$main_root" merge-base --is-ancestor "refs/heads/$branch" refs/heads/main 2> /dev/null; then
    echo "remove-worktree: removed $top; kept branch $branch, which has commits main does not"
  elif git -C "$main_root" branch --quiet -D "$branch"; then
    echo "remove-worktree: removed $top and $branch, which main has all of"
  else
    echo "remove-worktree: removed $top; kept branch $branch"
  fi
}

status=0
for path in "$@"; do
  remove "$path" || status=1
done
exit "$status"
