#!/usr/bin/env bash
# Commits exactly the named paths onto the current branch, in a checkout other
# sessions edit and commit in at the same time:
#
#   scripts/commit.sh -F <message-file> [--] <path>...
#
# A <path> goes in as the working tree has it: changed, new, or deleted.
# <path>=<copy> commits <copy>'s contents as <path>, for committing only part
# of a file's edits. Nothing else in the working tree or the shared index goes
# in, and the shared index comes out matching the commit for those paths.
# The files the named ones regenerate go in too, and are printed
# (scripts/regenerate-staged.ts).
# Files go in formatted, as the pre-commit hook formats them for `git commit`
# (scripts/format-staged.sh).
# A lint error in one of them refuses the commit (scripts/lint-staged.sh).
#
# The commit is built on a private index from the branch tip and the branch
# moves only if it is still at that tip, so a commit another session lands in
# between is never undone: the commit is built again on the new tip. A
# <path>=<copy> whose file the new tip changed fails instead, since the copy
# was made from the older version.
#
#   scripts/commit.sh --amend <sha> [-F <message-file>] [--] [<path>...]
#
# Replaces <sha>, the branch tip, with a commit of the new message, or its own
# without -F, and, when paths are named, those paths as the working tree has
# them, signed like any other. It refuses once anything has landed on top of
# <sha> or <sha> has been pushed, since either would mean rewriting work that
# is no longer only yours to rewrite. Use it, never `git commit --amend`, in a
# shared checkout: that takes in whatever the shared index holds.
set -euo pipefail

fail() {
  echo "commit: $1" >&2
  exit 1
}

if [[ "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
  # The comment at the top of this file.
  awk 'NR == 1 { next } !/^#/ { exit } { sub(/^# ?/, ""); print }' "$0"
  exit 0
fi

usage="usage: scripts/commit.sh -F <message-file> [--] <path>... | --amend <sha> [-F <message-file>] [--] [<path>...]"
index_dir=$(mktemp -d)
trap 'rm -rf "$index_dir"' EXIT
amend=""
if [[ "${1:-}" == "--amend" ]]; then
  [[ -n "${2:-}" ]] || fail "$usage"
  amend=$(git rev-parse --verify --quiet "$2^{commit}") || fail "$2 is not a commit"
  shift 2
fi
if [[ -n "$amend" && "${1:-}" != "-F" ]]; then
  [[ "${1:-}" == "--no-edit" ]] && shift
  [[ "${1:-}" == "--" ]] && shift
  # An -F after the paths would go in as one of them, and its file as another.
  [[ "${1:-}" != -* && " $* " != *" -F "* ]] || fail "$usage"
  (($# > 0)) || fail "name the paths to add to $(git rev-parse --short "$amend"), or give it a new message with -F"
  message="$index_dir/message"
  git log -1 --format=%B "$amend" | git stripspace > "$message"
else
  [[ "${1:-}" == "-F" && -n "${2:-}" ]] || fail "$usage"
  message=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
  [[ -s "$message" ]] || fail "$2 is empty or missing"
  shift 2
  [[ "${1:-}" == "--" ]] && shift
fi
# commit-tree runs no hooks, so the commit-msg hook's subject check runs here,
# and its copy-mark check once the commit's files are in the private index.
"$(dirname "$0")/commit-subject.sh" "$message"
[[ -n "$amend" ]] || (($# > 0)) || fail "name the paths to commit"

# Paths come relative to where this runs; git wants them from the top.
top=$(git rev-parse --show-toplevel)
specs=$(node -e '
  const path = require("node:path");
  const [top, ...args] = process.argv.slice(1);
  for (const arg of args) {
    const [file, copy] = arg.split("=");
    const relative = path.relative(top, path.resolve(file));
    if (relative.startsWith("..")) throw new Error(`${file} is outside the repository`);
    console.log(copy === undefined ? relative : `${relative}\t${path.resolve(copy)}`);
  }
' "$top" "$@")
cd "$top"
# Byte order, as git lists the staged paths they are compared against below:
# comm needs both sides sorted the same way, and a locale sort puts KIT.md
# after kit/ where git puts it before, which reads as a named path with no
# change.
paths=$(cut -f1 <<< "$specs" | LC_ALL=C sort -u)

# Brings the shared index to the commit for its paths, waiting up to 30 seconds
# for another session's git command to let go of the index. An index left on
# the old version would have the next plain `git commit` undo this one.
match_index() {
  local tries=0
  until { echo "$paths"; cat "$took"; } | tr '\n' '\0' | xargs -0 git reset -q -- 2> /dev/null; do
    tries=$((tries + 1))
    if ((tries >= 60)); then
      echo "commit: the commit landed, but the shared index stayed locked and still has the old version of its files; do not commit again, run: git reset -q -- $({ echo "$paths"; cat "$took"; } | tr '\n' ' ')" >&2
      return 0
    fi
    sleep 0.5
  done
}

# The files a commit takes beside its named paths, a line each.
took="$index_dir/took"
: > "$took"

subject=$(head -1 "$message")
# commit-tree is plumbing and ignores commit.gpgsign, so a commit is signed
# only when asked for here, the way `git commit` would sign it.
sign=()
if [[ "$(git config --bool commit.gpgsign || true)" == "true" ]]; then
  sign=(-S)
fi

if [[ -n "$amend" ]]; then
  [[ "$(git rev-parse HEAD)" == "$amend" ]] ||
    fail "$(git rev-parse --short "$amend") is not the branch tip any more; something landed on top of it, so make a new commit instead"
  if upstream=$(git rev-parse --verify --quiet '@{upstream}') &&
    git merge-base --is-ancestor "$amend" "$upstream"; then
    fail "$(git rev-parse --short "$amend") is already pushed; make a new commit instead"
  fi
  parent=$(git rev-parse --verify --quiet "$amend^") || fail "cannot amend a root commit"
  export GIT_INDEX_FILE="$index_dir/index"
  git read-tree "$amend"
  if [[ -n "$specs" ]]; then
    while IFS=$'\t' read -r file copy; do
      if [[ -z "$copy" ]]; then
        [[ -e "$file" || -L "$file" || -n "$(git ls-tree "$amend" -- "$file")" ]] || fail "$file: no such file"
        git update-index --add --remove -- "$file"
      else
        mode=$(git ls-tree "$amend" -- "$file" | cut -d' ' -f1)
        git update-index --add --cacheinfo "${mode:-100644},$(git hash-object -w -- "$copy"),$file"
      fi
    done <<< "$specs"
  fi
  node "$top/scripts/regenerate-staged.ts" "$parent" "$took" || true
  "$top/scripts/lint-staged.sh" "$parent"
  "$top/scripts/format-staged.sh" "$parent"
  node "$top/scripts/copy-marks.ts" "$message" "$parent"
  tree=$(git write-tree)
  [[ "$message" != "$index_dir/message" || "$tree" != "$(git rev-parse "$amend^{tree}")" ]] ||
    fail "none of the named paths differ from $(git rev-parse --short "$amend")"
  commit=$(git commit-tree ${sign[@]+"${sign[@]}"} "$tree" -p "$parent" -F "$message")
  unset GIT_INDEX_FILE
  # Moves the branch only if it is still at the commit being replaced.
  git update-ref -m "commit (amend): $subject" HEAD "$commit" "$amend" 2> /dev/null ||
    fail "the branch moved while amending; make a new commit instead"
  if [[ -n "$specs" ]]; then
    match_index
  fi
  git log -1 --format='commit: %h %s (replaces '"$(git rev-parse --short "$amend")"')' "$commit"
  exit 0
fi

for attempt in 1 2 3 4 5; do
  base=$(git rev-parse HEAD)
  if [[ -n "${previous_base:-}" && "$base" != "$previous_base" ]]; then
    while IFS=$'\t' read -r file copy; do
      [[ -z "$copy" ]] || git diff --quiet "$previous_base" "$base" -- "$file" ||
        fail "$file changed on the branch since its copy was made; make the copy again from the current version"
    done <<< "$specs"
  fi
  previous_base=$base

  export GIT_INDEX_FILE="$index_dir/index"
  git read-tree "$base"
  while IFS=$'\t' read -r file copy; do
    if [[ -z "$copy" ]]; then
      git update-index --add --remove -- "$file"
    else
      mode=$(git ls-tree "$base" -- "$file" | cut -d' ' -f1)
      git update-index --add --cacheinfo "${mode:-100644},$(git hash-object -w -- "$copy"),$file"
    fi
  done <<< "$specs"
  # Without renames, so a renamed file's old path counts as the deletion it is.
  staged=$(git diff --cached --name-only --no-renames "$base")
  [[ -n "$staged" ]] || fail "none of the named paths differ from HEAD"
  unchanged=$(LC_ALL=C comm -23 <(echo "$paths") <(echo "$staged"))
  [[ -z "$unchanged" ]] || fail "these named paths do not differ from HEAD: $unchanged"
  node "$top/scripts/regenerate-staged.ts" "$base" "$took" || true
  "$top/scripts/lint-staged.sh" "$base"
  "$top/scripts/format-staged.sh" "$base"
  node "$top/scripts/copy-marks.ts" "$message" "$base"
  commit=$(git commit-tree ${sign[@]+"${sign[@]}"} "$(git write-tree)" -p "$base" -F "$message")
  unset GIT_INDEX_FILE

  # Moves the branch only if it is still at the commit's parent.
  if git update-ref -m "commit: $subject" HEAD "$commit" "$base" 2> /dev/null; then
    match_index
    result=$(git log -1 --format='commit: %h %s' "$commit")
    echo "$result"
    # The Commits-to contracts of the commits that wrote the lines this one
    # changes, as a landing shows them. Shown, never enforced. The result goes
    # on both sides of the list, for a reader of either end.
    contracts=$(node "$top/scripts/commits-to.ts" "$base" "$commit" || true)
    if [[ -n "$contracts" ]]; then
      printf 'commit: %s\n%s\n' "$contracts" "$result"
    fi
    exit 0
  fi
  echo "commit: the branch moved while committing; building on the new tip (attempt $attempt)"
done
fail "the branch kept moving; rerun"
