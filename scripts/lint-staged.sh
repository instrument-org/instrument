#!/usr/bin/env bash
# Refuses a commit with a lint error in a file it adds or changes, which
# main's next push or CI would otherwise find once the session has moved on.
#
#   scripts/lint-staged.sh [<base>]   # what the index changes since <base>, HEAD by default
#
# Reads the index GIT_INDEX_FILE names, the shared one when unset. oxlint reads
# files on disk, so one whose working copy differs from what the index holds
# (part of it staged, or a commit.sh <path>=<copy>) is not checked here.
# Neither is code kept with a doc, which no lint run covers.
# Type-aware rules also read the files around it, which another session may be
# in the middle of editing: COMMIT_ALLOW=lint lets a commit past an error that
# comes from there.
set -euo pipefail

[[ ",${COMMIT_ALLOW:-}," != *,lint,* ]] || exit 0
top=$(git rev-parse --show-toplevel)
cd "$top"
base=${1:-HEAD}
oxlint="$top/node_modules/.bin/oxlint"
[[ -x "$oxlint" ]] || exit 0
git rev-parse --verify --quiet "$base^{commit}" > /dev/null || exit 0
# A merge brings in others' commits, each checked when it was made.
! git rev-parse --verify --quiet MERGE_HEAD > /dev/null || exit 0

files=()
while IFS=$'\t' read -r entry file; do
  [[ "$file" != docs/* && "$file" =~ \.(ts|tsx|mjs|cjs|js|jsx)$ && -f "$file" && ! -L "$file" ]] || continue
  read -r _ _ _ blob _ <<< "$entry"
  [[ "$(git hash-object -- "$file")" == "$blob" ]] || continue
  files+=("$file")
done < <(git -c core.quotePath=false diff --cached --raw --no-abbrev --diff-filter=AM --no-renames "$base")
((${#files[@]} > 0)) || exit 0

if output=$("$oxlint" --type-aware --quiet --format=agent --no-error-on-unmatched-pattern "${files[@]}" 2>&1); then
  exit 0
fi
# oxlint also exits 1 when it cannot run, as in a checkout whose dependencies
# are out of date, which says nothing about the files.
if ! grep -qE '^.+:[0-9]+:[0-9]+: error ' <<< "$output"; then
  echo "commit: lint could not run, so these files go in unchecked: $(grep -m1 . <<< "$output")" >&2
  exit 0
fi
echo "$output" >&2
echo "commit: nothing was committed; fix the lint errors above (pnpm exec oxlint --type-aware --fix <file> fixes some), then commit again" >&2
echo "commit: COMMIT_ALLOW=lint is only for an error that another session's unfinished edit causes" >&2
exit 1
