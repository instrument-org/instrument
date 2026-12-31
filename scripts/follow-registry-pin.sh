#!/usr/bin/env bash
# Moves registry/ to the skills commit the checkout pins, which git leaves
# where it was when HEAD moves: the checkout then reads as changed (` M
# registry`) and the app runs on the old skills. The post-checkout, post-rewrite,
# post-merge and post-commit hooks run it after a switch, a rebase or a merge.
# `git reset --hard` runs no hook.
#
#   scripts/follow-registry-pin.sh <commit HEAD was on before>
#
# Only a clean registry/ still at that commit's pin moves, so one somebody moved
# or edited stays as it is. A failed move only says so.
cd "$(git rev-parse --show-toplevel)" || exit 0
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
[[ -e registry/.git ]] || exit 0
old=$(git rev-parse --verify --quiet "${1:-}:registry") || exit 0
new=$(git rev-parse --verify --quiet HEAD:registry) || exit 0
[[ "$new" != "$old" && "$(git -C registry rev-parse HEAD)" == "$old" ]] || exit 0
[[ -z "$(git -C registry status --porcelain)" ]] || exit 0
output=$(git submodule update --quiet registry 2>&1 < /dev/null) ||
  echo "follow-registry-pin: registry/ is not at the commit this checkout pins; run \`git submodule update registry\`: $(tail -1 <<< "$output")" >&2
exit 0
