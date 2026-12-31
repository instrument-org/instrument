import assert from "node:assert/strict";
import { test } from "vitest";

import { gitCommands, refusal } from "./checkout-guard.ts";

const refused = (command: string) =>
  gitCommands(command, "/repo").some(
    ({ args, env }) => refusal(args, env) !== undefined,
  );

test("refuses what discards or takes in other sessions' edits", () => {
  for (const command of [
    "git stash",
    "git stash pop",
    "git restore src/a.ts",
    "git restore --staged --worktree src/a.ts",
    "git checkout -- src/a.ts",
    "git checkout main",
    "git switch -c mine",
    "git reset --hard HEAD",
    "git clean -fd",
    "git add -A",
    "git add .",
    "git commit --amend --no-edit",
    "git commit -am 'x'",
    "pnpm fix && git -c core.quotepath=off checkout -- a.ts",
    "cd sub; git stash",
  ]) {
    assert.equal(refused(command), true, command);
  }
});

test("lets through what touches only the index, history or a private index", () => {
  for (const command of [
    "git status",
    "git stash list",
    "git restore --staged src/a.ts",
    "git reset -q -- src/a.ts",
    "git add src/a.ts",
    "GIT_INDEX_FILE=/tmp/i git add -A",
    "git commit -F msg -- src/a.ts",
    "git log --oneline | head",
    "echo 'git stash'",
    "rg -n 'git checkout' docs",
  ]) {
    assert.equal(refused(command), false, command);
  }
});

test("lets through a heredoc that is only text here", () => {
  for (const command of [
    "cat > fetch.ps1 <<'E'\ncd C:\\repo\ngit checkout -q --detach abc\nE\nscp fetch.ps1 host:",
    "timeout 60 ssh host 'bash -s' <<'E'\ngit stash\nE",
    "ssh host bash -s <<E\ngit stash\nE",
    "cat <<-'E' | tee notes.md\n\tgit stash\n\tE\ngit status",
    "cat <<'A' <<'B'\ngit stash\nA\ngit stash\nB",
  ]) {
    assert.equal(refused(command), false, command);
  }
});

test("refuses a heredoc's commands where they may run here, and what follows it", () => {
  for (const command of [
    "bash <<'E'\ngit stash\nE",
    "/bin/zsh -s <<E\ngit stash\nE",
    ". /dev/stdin <<'E'\ngit stash\nE",
    "cat <<'E' | sh\ngit stash\nE",
    "cat > fix.sh <<'E'\ngit stash\nE\nbash fix.sh",
    "cat > fix <<'E'\ngit stash\nE\nchmod +x fix && ./fix",
    "cat>fix<<'E'\ngit stash\nE\nchmod +x fix; timeout -k 5 60 ./fix",
    "x=$(cat <<'E'\nhi\nE)\ngit stash\ncat <<'E'\nhi\nE",
    "cat > fix <<'E'\n#!/bin/bash\ngit stash\nE",
    "while read -r c; do $c; done <<'E'\ngit stash\nE",
    "cat > a.txt <<E\n$(git stash)\nE",
    "cat > a.txt <<'E'\nit's\nE\ngit stash",
    "cat > a.txt <<'E'\n E\ngit stash",
    "cat <<< E\ngit stash\nE",
    "echo $((1 << 2))\ngit stash",
  ]) {
    assert.equal(refused(command), true, command);
  }
});

test("follows cd and -C to the folder a git command runs in", () => {
  assert.deepEqual(
    gitCommands(
      "cd /elsewhere && git stash; git -C ../wt checkout x",
      "/repo",
    ).map(({ dir }) => dir),
    ["/elsewhere", "/wt"],
  );
  assert.deepEqual(
    gitCommands("cat > a <<'E'\ncd /elsewhere\nE\ngit stash", "/repo").map(
      ({ dir }) => dir,
    ),
    ["/repo"],
  );
});
