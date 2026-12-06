#!/usr/bin/env bash
# The checks scripts/land.sh runs on what a landing changes, from the top of
# the worktree being landed:
#
#   scripts/land-checks.sh preview <target>  # printed before queuing, never enforced
#   scripts/land-checks.sh all <target>      # what CI would fail on for the change
#   scripts/land-checks.sh types <target>    # the types alone, after an unrelated move
#
# What is checked is `git diff <target>...HEAD`, so a batch of branches is
# checked as one change. Exits nonzero on the first failing check.
set -euo pipefail

mode=${1:-}
target=${2:-}
[[ -n "$target" ]] || { echo "usage: scripts/land-checks.sh preview|all|types <target>" >&2; exit 1; }

fail() {
  echo "land: $1" >&2
  exit 1
}

changed=$(git diff --name-only "$target"...HEAD)

preview() {
  # What is failing on the target, printed before the slow checks.
  node scripts/ci-state.ts "$target" || true

  # The Commits-to trailers of the commits that wrote the lines this branch
  # changes or removes, so a contract one of them made is in view before landing
  # rather than found broken by a later review. Shown, never enforced.
  node -e '
    const { execFileSync } = require("node:child_process");
    const target = process.argv[1];
    const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28 });
    const writers = new Set();
    // A renamed file is blamed under the name the target has it by. A submodule
    // pin has no lines to blame.
    for (const entry of git("diff", "--name-status", "--diff-filter=MDR", "--ignore-submodules=all", `${target}...HEAD`).split("\n").filter(Boolean)) {
      const [, file, renamed = file] = entry.split("\t");
      const hunks = git("diff", "-U0", `${target}...HEAD`, "--", file, renamed).matchAll(/^@@ -(\d+)(?:,(\d+))? /gm);
      for (const [, start, count = "1"] of hunks) {
        if (count === "0") continue;
        const blame = git("blame", "--porcelain", "-L", `${start},+${count}`, target, "--", file);
        for (const [, sha] of blame.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) writers.add(sha);
      }
    }
    const found = [];
    for (const sha of writers) {
      const [subject, ...body] = git("log", "-1", "--format=%B", sha).split("\n");
      // A value wrapped onto unindented lines still reads as one contract, up to
      // the next trailer; a wrapped line that only looks like `Word: ...` is prose.
      let contract;
      for (const line of [...body, ""]) {
        if (contract !== undefined && line.trim() !== "" && !/^(Rejected|Commits-to|Not-tested|Tested|Related|Review|Fixes-CI|Upstream|Co-Authored-By|Signed-off-by): /i.test(line)) {
          contract += " " + line.trim();
          continue;
        }
        if (contract !== undefined) found.push(`  ${sha.slice(0, 9)} ${subject}\n    ${contract}`);
        contract = line.match(/^Commits-to: (.+)$/)?.[1];
      }
    }
    if (found.length > 0) {
      console.log("land: commits whose lines this branch changes made these contracts; check it keeps them:\n" + found.join("\n"));
    }
  ' "$target"

  # The architecture docs that describe what the branch changed, for a look
  # before landing. Shown, never enforced.
  node scripts/docs-citing.ts "$target...HEAD" || true
}

check_types() {
  pnpm exec turbo run check:types --filter="...[$target]" --output-logs errors-only
}
run_checks() {
  # Types across every package the branch touched and every package that
  # depends on one, since a changed signature breaks callers in files it never
  # opened; lint over the changed files alone,
  # from the root so each resolves its own package config, since what other work
  # left on the target is not this branch's to fix.
  check_types
  lintable=$(grep -E '\.(ts|tsx|mjs|cjs|js|jsx)$' <<< "$changed" | while read -r file; do
    [[ -f "$file" ]] && echo "$file"
  done || true)
  if [[ -n "$lintable" ]]; then
    # shellcheck disable=SC2086
    pnpm exec oxlint --type-aware --quiet --no-error-on-unmatched-pattern $lintable
  fi
  # Links and cited paths in docs/ and the docs indexes: a rename in code is
  # what breaks a doc, so a branch that renames fixes the docs it broke.
  node scripts/docs.ts || fail "docs/ has broken links or a stale index; fix what is printed (\`pnpm fix\` rewrites the indexes)"
  # Unused code anywhere, as CI checks it: deleting a caller leaves an export
  # unused in a file the branch never opened. Each finding is a line to fix.
  pnpm exec knip || fail "knip finds unused code; fix it before landing, wherever it is"

  # What Studio loads before its first window, against its budget, as CI
  # checks it. Its build is the slowest check here, so only a branch that
  # changes what a build bundles runs it: source outside tests, a manifest,
  # the lockfile, or the build's own config.
  if grep -E '^(apps/studio/(src/|electron-builder/|electron\.vite\.config\.|scripts/check-startup-bundle\.ts|package\.json)|packages/[^/]+/(src/|package\.json)|pnpm-lock\.yaml|pnpm-workspace\.yaml)' <<< "$changed" |
    grep -qvE '\.test\.tsx?$|\.test-d\.ts$|/__tests__/|/test-utils?/'; then
    pnpm --filter @instrument-org/studio run --if-present check:startup ||
      fail "Studio's startup bundle is over budget or takes in a banned package; see apps/studio/scripts/check-startup-bundle.ts"
  fi

  # What the React Compiler skips in the client files the branch changes
  # (apps/studio/scripts/react-compiler-skips.ts). A changed lockfile can move
  # the compiler itself, so it gets the whole client, as the unit test does; a
  # change to the skips file runs that test as one related to it, below.
  client=$(grep -E '^apps/studio/src/client/' <<< "$changed" | sed 's#^apps/studio/src/client/##' || true)
  if grep -qx 'pnpm-lock.yaml' <<< "$changed"; then
    (cd apps/studio && CI=true pnpm exec vitest run --project node src/client/react-compiler-coverage.test.ts) ||
      fail "the React Compiler skips or lets go of more than apps/studio/scripts/react-compiler-skips.ts records"
  elif [[ -n "$client" ]]; then
    # shellcheck disable=SC2086
    node apps/studio/scripts/react-compiler-skips.ts $client ||
      fail "the React Compiler skips or lets go of more than apps/studio/scripts/react-compiler-skips.ts records; fix what is printed"
  fi

  # The tests that import a changed source file, and the ones marked
  # `// land: every landing`, which read source as text and so are related to
  # no change, run in the package that owns them and in the projects its
  # test:ci runs (Studio's browser project is not). A changed file in another
  # package is handed over too, by its path from here, so the tests of the
  # packages that import it run.
  for package in apps/studio packages/workspace packages/ai-gateway packages/shared scripts; do
    up=$(sed -E 's#[^/]+#..#g' <<< "$package")
    files=$({
      grep -E "^$package/.*\.(ts|tsx)$" <<< "$changed" | sed "s#^$package/##" || true
      git grep -l '^// land: every landing' -- "$package" | sed "s#^$package/##" || true
      grep -E '^packages/.*\.(ts|tsx)$' <<< "$changed" | grep -v "^$package/" | sed "s#^#$up/#" || true
    } | sort -u)
    if [[ -n "$files" && -f "$package/vitest.config.ts" ]]; then
      projects=()
      if [[ "$package" == "apps/studio" ]]; then
        projects=(--project node --project dom)
      fi
      # shellcheck disable=SC2086
      (cd "$package" && CI=true pnpm exec vitest related --run --passWithNoTests --maxWorkers=40% \
        ${projects[@]+"${projects[@]}"} $files)
    fi
  done
}

case "$mode" in
  preview) preview ;;
  all) run_checks ;;
  types) check_types ;;
  *) fail "unknown check $mode; preview, all or types" ;;
esac
