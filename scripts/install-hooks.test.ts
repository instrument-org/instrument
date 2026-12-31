import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

let dir: string;
let repo: string;

const env = {
  ...process.env,
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_AUTHOR_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_CONFIG_GLOBAL: "/dev/null",
};
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env }).trim();
const write = (file: string, text: string, mode = 0o644) => {
  const to = path.join(repo, file);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, text, { mode });
};
/** The hooks that ran since the last call, each as it says where it is from. */
const ran = () => {
  const log = path.join(dir, "ran");
  const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  fs.rmSync(log, { force: true });
  return lines.split("\n").filter(Boolean);
};
const says = (what: string) =>
  `#!/usr/bin/env bash\necho "${what} $*" >> "${path.join(dir, "ran")}"\n`;

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hooks-")));
  repo = path.join(dir, "repo");
  fs.mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  fs.mkdirSync(path.join(repo, "scripts"));
  fs.copyFileSync(
    path.join(root, "scripts/install-hooks.ts"),
    path.join(repo, "scripts/install-hooks.ts"),
  );
  write(".githooks/post-checkout", says("main's"), 0o755);
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "main");
  git(repo, "checkout", "-q", "-b", "theirs");
  write(".githooks/post-checkout", says("theirs"), 0o755);
  write(".githooks/post-commit", says("theirs"), 0o755);
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "theirs");
  git(repo, "checkout", "-q", "main");
  execFileSync("node", ["scripts/install-hooks.ts"], { cwd: repo, env });
});
afterEach(() => {
  fs.rmSync(dir, { force: true, recursive: true });
});

it("runs main's hook when a branch with another is checked out", () => {
  git(repo, "checkout", "-q", "theirs");
  expect(ran()).toEqual([expect.stringMatching(/^main's [0-9a-f]+ .* 1$/)]);

  git(repo, "worktree", "add", "-q", path.join(dir, "worktree"), "-b", "third");
  expect(ran()).toEqual([expect.stringMatching(/^main's /)]);
});

it("runs none of a hook only the branch has, after its own install", () => {
  git(repo, "checkout", "-q", "theirs");
  execFileSync("node", ["scripts/install-hooks.ts"], { cwd: repo, env });
  ran();
  git(repo, "commit", "-q", "--allow-empty", "-m", "another");
  expect(ran()).toEqual([]);
});

it("runs no hook where there is no local main", () => {
  git(repo, "checkout", "-q", "theirs");
  git(repo, "branch", "-D", "main");
  ran();
  git(repo, "checkout", "-q", "HEAD~1");
  expect(ran()).toEqual([]);
});
