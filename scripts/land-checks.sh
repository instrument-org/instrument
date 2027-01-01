#!/usr/bin/env bash
# The checks a session can run on its change before landing it, from the top of
# its worktree. It picks the ones the change needs: scripts/land.sh runs none
# and lands whatever they said.
#
#   scripts/land-checks.sh preview <target>  # what has run on the change, what the target is
#                                            # failing, and the contracts and docs it touches
#   scripts/land-checks.sh types <target>    # every package it touches or that depends on one
#   scripts/land-checks.sh lint <target>     # the files it changes
#   scripts/land-checks.sh docs <target>     # links, cited paths and indexes in docs/
#   scripts/land-checks.sh unused <target>   # unused code across the repo
#   scripts/land-checks.sh compiler <target> # what the React Compiler skips in the files it changes
#   scripts/land-checks.sh all <target>      # all of the above
#   scripts/land-checks.sh tests <target>    # the node and dom tests it reaches, the
#                                            # RELATED_TESTS_LIMIT nearest at most
#   scripts/land-checks.sh browser <target> [<file>...]
#                                            # Studio's browser tests nearest it, or the
#                                            # given ones, by any path to them
#   scripts/land-checks.sh build <target>    # Studio's startup bundle against its budget
#   scripts/land-checks.sh ci <target>       # with LAND_CI=1, CI on the change, before it lands
#   scripts/land-checks.sh after-push <target> <sha>
#                                            # once CI on a pushed landing finishes, what
#                                            # it turned red (scripts/ci-state.ts --after)
#   scripts/land-checks.sh modes             # the modes land.sh asks about, `chosen` among
#                                            # them: the session chooses its checks
#
# What is checked is `git diff <target>...HEAD`. A failing test in a file the
# change does not touch runs once more, and then on the target, before it
# counts, and is logged as flaky either way. Exits nonzero on a failing check.
#
# CI runs every check, the tests and the build after the push, on Linux and
# Windows, which `after-push` reports for the landing's session to fix. A test
# only a Mac runs is not in CI.
# `LAND_CI=1 scripts/land.sh` runs CI first, for a change most likely to break
# on another platform: `ci` pushes the change merged onto the target as a
# commit of its own to `land/<branch>`, which ci.yml runs on, and waits for
# that run (scripts/ci-state.ts --candidate). It lands unless the run fails
# what the target's last few runs did not. A change to docs/ alone and a
# target other than main skip it.
#
# instrument-org/internal and instrument-org/skills land through the same
# agent-hooks land.sh with a land-checks.sh of their own, which it runs before
# each landing there.
set -euo pipefail

mode=${1:-}
target=${2:-}
if [[ "$mode" == modes ]]; then
  echo "preview all types ci after-push chosen"
  exit 0
fi
[[ -n "$target" ]] || { echo "usage: scripts/land-checks.sh preview|all|types|lint|docs|unused|compiler|tests|build|ci <target> | browser <target> [<file>...] | after-push <target> <sha>" >&2; exit 1; }

fail() {
  echo "land: $1" >&2
  exit 1
}

changed=$(git diff --name-only "$target"...HEAD)

# The checks run in this worktree, one `<sha> <check> passed|failed` a line.
# Landing deletes that with the worktree, so the log every checkout shares gets
# a `session-check <branch> <check> passed|failed <seconds>` line too.
ran=$(git rev-parse --path-format=absolute --git-dir)/land-checks-ran
record() {
  local outcome=passed
  (($1 == 0)) || outcome=failed
  echo "$(git rev-parse HEAD) $mode $outcome" >> "$ran"
  local shared branch
  branch=$(git branch --show-current)
  shared=$(git rev-parse --path-format=absolute --git-common-dir)/check-slots
  mkdir -p "$shared"
  echo "$(date +%FT%T) session-check ${branch:-detached} $mode $outcome $SECONDS" >> "$shared/log"
}

preview() {
  # The last outcome of each check here, and whether the branch has changed
  # since. A rebase counts as a change.
  local check last sha outcome none=
  for check in types lint docs unused compiler tests browser build; do
    last=$(grep -E "^[0-9a-f]+ ($check$([[ "$check" =~ ^(tests|browser|build)$ ]] || echo '|all')) " "$ran" 2> /dev/null | tail -1 || true)
    if [[ -z "$last" ]]; then
      none+=" $check"
      continue
    fi
    read -r sha _ outcome <<< "$last"
    if [[ "$sha" == "$(git rev-parse HEAD)" ]]; then
      echo "land: $check $outcome"
    else
      echo "land: $check $outcome before the branch last changed"
    fi
  done
  [[ -z "$none" ]] || echo "land: not run on this branch:$none"
  if [[ " $none " == *" browser "* ]]; then
    preview_browser
  fi

  # What is failing on the target.
  node scripts/ci-state.ts "$target" || true

  # The Commits-to contracts of the commits that wrote the lines this branch
  # changes or removes. Shown, never enforced.
  node scripts/commits-to.ts "$target" HEAD | sed 's/^commits whose/land: commits whose/' || true

  # The architecture docs that describe what the branch changed, for a look
  # before landing. Shown, never enforced.
  node scripts/docs-citing.ts "$target...HEAD" || true
}

check_types() {
  pnpm exec turbo run check:types --filter="...[$target]" --output-logs errors-only
}
# Lint over the given files alone, from the root so each resolves its own
# package config, since what other work left on the target is not this
# branch's to fix.
lint_files() {
  local lintable
  lintable=$(grep -E '\.(ts|tsx|mjs|cjs|js|jsx)$' <<< "$1" | while read -r file; do
    [[ -f "$file" ]] && echo "$file"
  done || true)
  if [[ -n "$lintable" ]]; then
    # shellcheck disable=SC2086
    pnpm exec oxlint --type-aware --quiet --no-error-on-unmatched-pattern $lintable
  fi
}
# Links and cited paths in docs/ and the docs indexes: a rename in code is what
# breaks a doc, so a branch that renames fixes the docs it broke.
check_docs() {
  node scripts/docs.ts || fail "docs/ has broken links or a stale index; fix what is printed (\`pnpm fix\` rewrites the indexes)"
}
# Unused code anywhere, as CI checks it: deleting a caller leaves an export
# unused in a file the branch never opened. What only tests use in Studio
# counts too (knip.production.config.ts).
check_unused() {
  pnpm check:unused || fail "knip finds unused code, or code only tests use, printed above; knip.production.config.ts says how to mark a test helper"
}
# What Studio loads before its first window, against its budget, as CI checks
# it.
check_build() {
  pnpm --filter @instrument-org/studio run --if-present check:startup ||
    fail "Studio's startup bundle is over budget or takes in a banned package, or a built file has a character that doubles its memory; see apps/studio/scripts/check-startup-bundle.ts"
}
# What the React Compiler skips in the client files the branch changes
# (apps/studio/scripts/react-compiler-skips.ts). A changed lockfile can move
# the compiler itself, and a change to the script what it records, so both get
# the whole client.
check_compiler() {
  local client
  client=$(grep -E '^apps/studio/src/client/' <<< "$changed" | sed 's#^apps/studio/src/client/##' || true)
  if grep -qxE 'pnpm-lock.yaml|apps/studio/scripts/react-compiler-skips.ts' <<< "$changed"; then
    client=--all
  fi
  [[ -n "$client" ]] || return 0
  # shellcheck disable=SC2086
  node apps/studio/scripts/react-compiler-skips.ts $client ||
    fail "the React Compiler skips or lets go of more than apps/studio/scripts/react-compiler-skips.ts records; fix what is printed"
}
check_all() {
  check_types
  lint_files "$changed"
  check_docs
  check_unused
  check_compiler
}

# Whether the Claude Code a new Agent SDK brings still reads the transcripts
# the app writes for it. A bump changes no source file, so no test is related
# to it, and a release that skips part of a chat's history says nothing.
check_claude_code() {
  local manifests
  manifests=$(git diff "$target"...HEAD -- pnpm-lock.yaml '*package.json')
  grep -qE '^[+-].*@anthropic-ai/claude-agent-sdk' <<< "$manifests" || return 0
  (cd packages/ai-gateway && CI=true pnpm exec vitest run \
    src/lib/providers/claude-account/replay-transcript-claude-code.test.ts) ||
    fail "the new Agent SDK's Claude Code does not send the model all of the history we write for it; see docs/findings/claude-agent-sdk-will-refuse-assistant-history.md"
}

# Appends a line to the shared check-slots log, as agent-hooks' check-slots.sh
# does.
log_line() {
  local dir
  dir="$(git rev-parse --path-format=absolute --git-common-dir)/check-slots"
  mkdir -p "$dir"
  echo "$(date +%FT%T) $*" >> "$dir/log"
}

# Runs `vitest related` on the given changed files in a package, or `vitest run`
# on the given tests, and, when it fails only in test files the
# change does not touch, runs those files once more on their own: other
# sessions' timing tests fail under a landing's load, and a landing should not
# stop on them. Each is logged as `flaky <file>` whether the second run passes
# or not, so the log lists what to fix. Files that fail again are run on the
# target, and a landing goes on past tests that fail there too, since another
# change broke them. A failed test file the change touches, a failure the
# report names no file for, or one that passes on the target fails the
# landing, and its last lines say which it was.
vitest_in() {
  local package=$1 command=$2
  shift 2
  local report again status=0 asked=0 failed file untouched=() touched=false projects=()
  while [[ "${1:-}" == --project ]]; do
    projects+=("$1" "$2")
    shift 2
  done
  report=$(mktemp "${TMPDIR:-/tmp}/land-vitest.XXXXXX")
  (cd "$package" && CI=true pnpm exec vitest "$command" --run --passWithNoTests --maxWorkers=40% \
    --reporter=default --reporter=json --outputFile.json="$report" ${projects[@]+"${projects[@]}"} "$@") || status=$?
  if ((status == 0)); then
    rm -f "$report"
    return 0
  fi
  # The failed test files, by their path from the top of the worktree.
  failed=$(node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    let report;
    try { report = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { process.exit(0); }
    for (const result of report.testResults ?? []) {
      if (result.status === "failed") console.log(path.relative(process.cwd(), result.name));
    }
  ' "$report")
  rm -f "$report"
  [[ -n "$failed" ]] || return "$status"
  while read -r file; do
    [[ -n "$file" ]] || continue
    if grep -qxF "$file" <<< "$changed"; then
      touched=true
    else
      untouched+=("$file")
    fi
  done <<< "$failed"
  if [[ "$touched" == true ]]; then
    echo "land: tests fail, at least one in a file this change edits:"
    sed 's/^/  /' <<< "$failed"
    return "$status"
  fi
  for file in "${untouched[@]}"; do
    log_line "flaky $file"
  done
  echo "land: running once more the failed tests in files this change does not touch: ${untouched[*]}"
  # Vitest reports each failure, with its diff, on stderr.
  again=$(mktemp "${TMPDIR:-/tmp}/land-vitest.XXXXXX")
  if { (cd "$package" && CI=true pnpm exec vitest run --passWithNoTests --maxWorkers=40% \
    ${projects[@]+"${projects[@]}"} "${untouched[@]/#$package\//}" 2>&1 >&3) | tee "$again" >&2; } 3>&1; then
    rm -f "$again"
    return 0
  fi
  fails_on_target "$package" ${projects[@]+"${projects[@]}"} "${untouched[@]/#$package\//}" || asked=$?
  if ((asked == 0)); then
    rm -f "$again"
    echo "land: ${untouched[*]} fail on $target as well, so this landing goes on; name them in your report"
    return 0
  fi
  if ((asked == 1)); then
    echo "land: these failed here twice and pass on $target, so they are this change's to fix:"
  else
    echo "land: these failed here twice, and could not be run on $target:"
  fi
  awk '/Failed (Tests|Suites) [0-9]/ { on = 1 } on && lines++ < 80 { print } END { if (lines > 80) print "(" lines - 80 " more lines above)" }' "$again"
  rm -f "$again"
  return 1
}

# Whether the given test files fail on the target too, run in this worktree
# switched to the target and back, the registry submodule with it: `git
# checkout` leaves a submodule where it was, and a test that reads the skills
# would then fail on the target for this change's skills. Not asked when the
# change moves the lockfile, since the target's tests would run on this
# change's dependencies. Returns 1 when they pass there, 2 when not asked.
fails_on_target() {
  local package=$1 head status=0
  shift
  ! grep -qxF pnpm-lock.yaml <<< "$changed" || return 2
  head=$(git symbolic-ref -q --short HEAD || git rev-parse HEAD)
  git checkout -q --detach "$target" || return 2
  trap 'git checkout -q "$head" && git submodule update -q registry' EXIT
  if ! git submodule update -q registry; then
    git checkout -q "$head"
    git submodule update -q registry || true
    trap 'record $?' EXIT
    return 2
  fi
  echo "land: running them on $target, to see whether they fail there as well"
  (cd "$package" && CI=true pnpm exec vitest run --passWithNoTests --maxWorkers=40% "$@") || status=$?
  git checkout -q "$head"
  git submodule update -q registry
  trap 'record $?' EXIT
  ((status != 0))
}

# The most test files a landing runs, across the packages. What a change
# reaches grows with the code: one import added to a file every test loads can
# take it from a few hundred to all of them. CI runs every test after the push.
RELATED_TESTS_LIMIT=250

# The tests that import one of the given changed files, and the ones marked
# `// land: every landing`, which read source as text and so are related to no
# change, run in the package that owns them and in the projects its test:ci
# runs (Studio's browser project is not). A changed file in another package is
# handed over too, by its path from here, so the tests of the packages that
# import it run. Past RELATED_TESTS_LIMIT, the nearest by import distance run
# (scripts/nearest-tests.ts), and all of them when that can't tell which.
related_tests() {
  local list=$1 package up files projects dir command runs
  dir=$(mktemp -d "${TMPDIR:-/tmp}/land-related.XXXXXX")
  for package in apps/studio packages/workspace packages/ai-gateway packages/shared scripts; do
    up=$(sed -E 's#[^/]+#..#g' <<< "$package")
    files=$({
      grep -E "^$package/.*\.(ts|tsx)$" <<< "$list" | sed "s#^$package/##" || true
      git grep -l '^// land: every landing' -- "$package" | sed "s#^$package/##" || true
      grep -E '^packages/.*\.(ts|tsx)$' <<< "$list" | grep -v "^$package/" | sed "s#^#$up/#" || true
    } | sort -u)
    if [[ -n "$files" && -f "$package/vitest.config.ts" ]]; then
      echo "$package"$'\t'"$(tr '\n' '\t' <<< "$files" | sed $'s/\t$//')" >> "$dir/changed"
    fi
  done
  if [[ -f "$dir/changed" ]] &&
    ! node scripts/nearest-tests.ts "$RELATED_TESTS_LIMIT" "$dir/nearest" < "$dir/changed"; then
    echo "land: could not tell which tests are nearest the change; running every related one"
    rm -f "$dir/nearest"
  fi
  command=related
  runs=$(cat "$dir/changed" 2> /dev/null || true)
  if [[ -s "$dir/nearest" ]]; then
    command=run
    runs=$(cat "$dir/nearest")
  fi
  rm -rf "$dir"
  for package in apps/studio packages/workspace packages/ai-gateway packages/shared scripts; do
    files=$(grep "^$package"$'\t' <<< "$runs" | cut -f2- | tr '\t' '\n' || true)
    if [[ -n "$files" ]]; then
      projects=()
      if [[ "$package" == "apps/studio" ]]; then
        projects=(--project node --project dom)
      fi
      # shellcheck disable=SC2086
      vitest_in "$package" "$command" ${projects[@]+"${projects[@]}"} $files
    fi
  done
}

# How many of the browser tests nearest a change `browser` runs, with up to 10
# more that name a file it changes. That many take under a minute on an idle
# Mac.
BROWSER_TESTS_LIMIT=20

# The browser tests to run for the change, by their path from apps/studio.
browser_tests_near() {
  local files out
  files=$(grep -E '^(apps/studio|packages)/.*\.(ts|tsx)$' <<< "$changed" |
    sed -E 's#^apps/studio/##; s#^packages/#../../packages/#' || true)
  [[ -n "$files" ]] || return 0
  out=$(mktemp "${TMPDIR:-/tmp}/land-browser.XXXXXX")
  printf 'apps/studio\t%s\n' "$(tr '\n' '\t' <<< "$files" | sed $'s/\t$//')" |
    node scripts/nearest-tests.ts --browser "$BROWSER_TESTS_LIMIT" "$out"
  cut -f2 "$out"
  rm -f "$out"
}

# Names the tests `browser` would run, for the session to judge by.
preview_browser() {
  local near count names
  near=$(browser_tests_near) || return 0
  [[ -n "$near" ]] || return 0
  count=$(wc -l <<< "$near" | tr -d ' ')
  names=$(sed -E 's#.*/##; s#\.browser\.test\.tsx?$##' <<< "$near" | paste -sd ' ' -)
  echo "land: \`browser\` runs the $count browser tests nearest this change, or the ones you name after the target: $names"
}

browser_tests() {
  local files=() file
  if (($# > 0)); then
    for file in "$@"; do
      file=${file#"$PWD/"}
      files+=("${file#apps/studio/}")
    done
  else
    while read -r file; do
      [[ -z "$file" ]] || files+=("$file")
    done < <(browser_tests_near)
  fi
  if ((${#files[@]} == 0)); then
    echo "land: no browser test imports what this change touches; name the ones to run after the target"
    return 0
  fi
  # Without CI set, so it takes a test turn and a flake shows as a failure.
  (cd apps/studio && pnpm exec vitest run --project browser "${files[@]}")
}

# With LAND_CI=1, CI on the change merged onto the target, before it lands.
# The merge commit carries fixed dates, so the same change on the same target
# is the same commit, and a rerun reads the run it already had.
ci_checks() {
  local branch tree sha pushed status=0 unpushed sign=()
  [[ -n "${LAND_CI:-}" ]] || return 0
  if [[ "$target" != main ]]; then
    echo "land: CI runs before landing only onto main; not running it for $target"
    return 0
  fi
  if ! grep -qv '^docs/' <<< "$changed"; then
    echo "land: the change is to docs/ alone; landing without CI on it"
    return 0
  fi
  branch=$(git branch --show-current)
  tree=$(git merge-tree --write-tree "$target" HEAD) ||
    fail "$branch conflicts with $target; rebase onto it and resolve the conflict first"
  # The pre-push hook refuses an unsigned commit where git is set to sign, and
  # commit-tree signs only when asked.
  if [[ "$(git config --bool commit.gpgsign || true)" == "true" ]]; then
    sign=(-S)
  fi
  sha=$(GIT_AUTHOR_DATE='@0 +0000' GIT_COMMITTER_DATE='@0 +0000' \
    git commit-tree ${sign[@]+"${sign[@]}"} "$tree" -p "$target" -p HEAD -m "land: check $branch on $target")
  # GitHub answers a new branch's push with a pull request link; nothing here
  # opens one.
  if ! pushed=$(git push --quiet --force origin "$sha:refs/heads/land/$branch" 2>&1); then
    grep -v '^remote:' <<< "$pushed" >&2 || true
    fail "could not push the change to land/$branch for CI; landing without LAND_CI=1 skips it"
  fi
  echo "land: running CI on this change (usually 5 to 10 minutes): land/$branch"
  node scripts/ci-state.ts "$target" --candidate "land/$branch" "$sha" || status=$?
  git push --quiet origin --delete "land/$branch" 2> /dev/null || true
  # The run checked local main as it stands, other sessions' unpushed commits
  # included, which the landing's push would carry too.
  unpushed=$(git rev-list --count "origin/$target..$target" 2> /dev/null || echo 0)
  if ((status != 0 && unpushed > 0)); then
    echo "land: local $target has $unpushed commit(s) origin lacks, which this run checked too; a failure in files this branch does not touch may be theirs, so name it to their session or wait for its fix" >&2
  fi
  return "$status"
}

case "$mode" in
  all | types | lint | docs | unused | compiler | tests | browser | build) trap 'record $?' EXIT ;;
esac
case "$mode" in
  preview) preview ;;
  all) check_all ;;
  types) check_types ;;
  lint) lint_files "$changed" ;;
  docs) check_docs ;;
  unused) check_unused ;;
  compiler) check_compiler ;;
  tests)
    check_claude_code
    related_tests "$changed"
    ;;
  browser) browser_tests "${@:3}" ;;
  build) check_build ;;
  ci) ci_checks ;;
  # exec: bash reads a script as it runs, and this one waits long enough for a
  # commit to the primary checkout to change the file under it.
  after-push) exec node scripts/ci-state.ts "$target" --after "${3:?after-push needs the pushed sha}" ;;
  *) fail "unknown check $mode; see the top of scripts/land-checks.sh" ;;
esac
