#!/usr/bin/env bash
# Fetches the bundled tools (uutils, ffmpeg and the rest, gitignored in
# apps/studio/resources) that the checkout pins at another version than it has.
# The post-rewrite, post-merge and post-commit hooks run it once a rebase or a
# merge brings in new pins: `pnpm install` fetches them only when it installs
# something, so tests would otherwise run old tools and fail. Each script stops
# at once where its version is already there. A failed download only says so.
studio="$(git rev-parse --show-toplevel)/apps/studio"
[[ -d "$studio/node_modules" ]] || exit 0
cd "$studio" || exit 0
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
# The download scripts run from the checkout, where a merge can bring in
# anyone's, so they run only when they are main's.
if ! git diff --quiet refs/heads/main -- 'scripts/download-*.ts' scripts/shared-copies.ts 'electron-builder/*-release.ts'; then
  echo "fetch-bundled-tools: this checkout downloads its tools another way than main does, so none were fetched; run \`pnpm --filter @instrument-org/studio run postinstall\` if it needs new ones" >&2
  exit 0
fi
for script in scripts/download-*.ts; do
  case "$script" in *.test.ts) continue ;; esac
  output=$(node "$script" 2>&1 < /dev/null) ||
    echo "fetch-bundled-tools: $script failed, so tests may run an old copy of its tool: $(tail -1 <<< "$output")" >&2
done
exit 0
