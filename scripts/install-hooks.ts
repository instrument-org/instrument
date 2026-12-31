// Points git at hooks that run as they are on main, whichever branch is
// checked out. git runs post-checkout the moment a branch's files land, so
// hooks read from the checkout would let a branch from anyone's pull request
// run code by being checked out.
//
// Writes a file for each hook in `.githooks/` to a folder in the .git every
// worktree shares. Each reads the hook of its name from the local main and
// runs that, so an edit to `.githooks/` takes effect once it is on main. A
// clone with no local main, such as a pull request's in CI, runs none.
//
//   node scripts/install-hooks.ts   (`pnpm install` runs it, as `prepare`)

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const RUNNER = `#!/usr/bin/env bash
# Runs this hook as it is on main (scripts/install-hooks.ts, which wrote this).
name=\${0##*/}
hook=$(git show "refs/heads/main:.githooks/$name" 2> /dev/null) || exit 0
exec bash -c "$hook" "$name" "$@"
`;

const root = path.resolve(import.meta.dirname, "..");
const git = (...args: string[]) =>
  execFileSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

try {
  const folder = path.join(
    git("rev-parse", "--path-format=absolute", "--git-common-dir"),
    "hooks-from-main",
  );
  fs.mkdirSync(folder, { recursive: true });
  for (const name of fs.readdirSync(path.join(root, ".githooks"))) {
    const file = path.join(folder, name);
    // Through a rename, since git may be running the one already there.
    fs.writeFileSync(`${file}.${process.pid}`, RUNNER, { mode: 0o755 });
    fs.renameSync(`${file}.${process.pid}`, file);
  }
  git("config", "core.hooksPath", folder);
} catch (error) {
  // An install outside a git checkout has no hooks to set up.
  console.warn(
    `install-hooks: git's hooks are not set up: ${error instanceof Error ? error.message : String(error)}`,
  );
}
