import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.join(import.meta.dirname, "remove-worktree.sh");

describe.skipIf(process.platform === "win32")("remove-worktree.sh", () => {
  let dir: string;
  let repo: string;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const git = (cwd: string, ...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=a",
        "-c",
        "user.email=a@b.c",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "protocol.file.allow=always",
        ...args,
      ],
      { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "ignore"] },
    );
  // A worktree with the submodule checked out, on a branch of its own name.
  const worktree = (name: string) => {
    const at = path.join(dir, name);
    git(repo, "worktree", "add", "-q", "-b", name, at);
    git(at, "submodule", "update", "-q", "--init");
    return at;
  };
  const commit = (at: string) =>
    git(at, "commit", "-q", "--allow-empty", "-m", "work");
  const remove = (...paths: string[]) =>
    spawnSync(script, paths, { cwd: repo, encoding: "utf8", env });

  beforeEach(() => {
    dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "remove-worktree-")),
    );
    const skills = path.join(dir, "skills");
    repo = path.join(dir, "repo");
    for (const each of [skills, repo]) {
      git(dir, "init", "-q", "-b", "main", each);
      commit(each);
    }
    git(repo, "submodule", "--quiet", "add", skills, "registry");
    fs.writeFileSync(path.join(repo, "file"), "");
    git(repo, "add", "file");
    git(repo, "commit", "-qm", "registry");
  });
  afterEach(() => {
    fs.rmSync(dir, { force: true, recursive: true });
  });

  it("removes a clean worktree, and its branch only when main has all of it", () => {
    const merged = worktree("merged");
    const ahead = worktree("ahead");
    commit(ahead);
    expect(remove(merged, ahead).status).toBe(0);
    expect(fs.existsSync(merged)).toBe(false);
    expect(fs.existsSync(ahead)).toBe(false);
    expect(git(repo, "branch", "--format=%(refname:short)")).toBe(
      "ahead\nmain\n",
    );
  });

  it("keeps what holds work, removing the others named beside it", () => {
    const untracked = worktree("untracked");
    fs.writeFileSync(path.join(untracked, "new.ts"), "");
    const locked = worktree("locked");
    git(repo, "worktree", "lock", locked);
    const detached = worktree("detached");
    git(detached, "checkout", "-q", "--detach");
    commit(detached);
    const hidden = worktree("hidden");
    fs.writeFileSync(path.join(hidden, "file"), "edited");
    git(hidden, "update-index", "--skip-worktree", "file");
    const autostash = worktree("autostash");
    fs.writeFileSync(path.join(autostash, "file"), "edited");
    git(
      autostash,
      "-c",
      "sequence.editor=echo break >",
      "rebase",
      "-q",
      "-i",
      "--autostash",
      "HEAD",
    );
    const skills = worktree("skills-branch");
    git(path.join(skills, "registry"), "checkout", "-q", "-b", "mine");
    commit(path.join(skills, "registry"));
    git(path.join(skills, "registry"), "checkout", "-q", "--detach", "HEAD^");
    const clean = worktree("clean");

    const run = remove(
      repo,
      untracked,
      locked,
      detached,
      hidden,
      autostash,
      skills,
      clean,
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("?? new.ts");
    expect(run.stderr).toContain(`kept ${locked}: locked`);
    expect(fs.readdirSync(dir).toSorted()).toEqual([
      "autostash",
      "detached",
      "hidden",
      "locked",
      "repo",
      "skills",
      "skills-branch",
      "untracked",
    ]);
  });
});
