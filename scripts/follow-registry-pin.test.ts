import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");

// Runs git with this repo's own hooks, over a repo whose main pins a newer
// skills commit than the branch it is on.
describe.skipIf(process.platform === "win32")("follow-registry-pin.sh", () => {
  let dir: string;
  let repo: string;
  let registry: string;
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
    ),
    GIT_ALLOW_PROTOCOL: "file",
    GIT_AUTHOR_EMAIL: "a@b.c",
    GIT_AUTHOR_NAME: "a",
    GIT_COMMITTER_EMAIL: "a@b.c",
    GIT_COMMITTER_NAME: "a",
    // Leaves out the person's own settings, such as signing commits.
    GIT_CONFIG_GLOBAL: os.devNull,
    GIT_EDITOR: "true",
  };
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  const write = (file: string, text: string) => {
    fs.writeFileSync(path.join(repo, file), text);
    git(repo, "add", file);
    git(repo, "commit", "-qm", file);
  };
  const pin = (skill: string) => {
    git(registry, "checkout", "-q", skill);
    git(repo, "commit", "-qm", `pin ${skill}`, "registry");
  };
  /** The skills tag registry/ is at, and what git status says of the checkout. */
  const state = () => [
    git(registry, "describe", "--tags"),
    git(repo, "status", "--porcelain"),
  ];

  beforeEach(() => {
    dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "follow-registry-pin-")),
    );
    const skills = path.join(dir, "skills");
    repo = path.join(dir, "repo");
    registry = path.join(repo, "registry");
    git(dir, "init", "-q", "-b", "main", skills);
    for (const tag of ["one", "two", "three"]) {
      git(skills, "commit", "-q", "--allow-empty", "-m", tag);
      git(skills, "tag", tag);
    }
    git(dir, "init", "-q", "-b", "main", repo);
    git(repo, "submodule", "--quiet", "add", skills, "registry");
    fs.mkdirSync(path.join(repo, "scripts"));
    for (const each of [
      ".githooks",
      "scripts/follow-registry-pin.sh",
      "scripts/install-hooks.ts",
    ]) {
      fs.cpSync(path.join(root, each), path.join(repo, each), {
        recursive: true,
      });
    }
    git(registry, "checkout", "-q", "one");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "pin one");
    execFileSync("node", ["scripts/install-hooks.ts"], { cwd: repo });
    git(repo, "branch", "mine");
    pin("two");
    write("shared", "main's");
    git(repo, "checkout", "-q", "mine");
  });
  afterEach(() => {
    fs.rmSync(dir, { force: true, recursive: true });
  });

  it("follows a switch, a rebase with commits and one without, and a merge", () => {
    expect(state()).toEqual(["one", ""]);
    git(repo, "rebase", "-q", "main");
    expect(state()).toEqual(["two", ""]);

    git(repo, "checkout", "-q", "-B", "mine", "main~2");
    write("mine", "");
    expect(state()).toEqual(["one", ""]);
    git(repo, "rebase", "-q", "main");
    expect(state()).toEqual(["two", ""]);

    git(repo, "checkout", "-q", "-B", "mine", "main~2");
    write("mine", "");
    git(repo, "merge", "-q", "main");
    expect(state()).toEqual(["two", ""]);
  });

  it("follows a merge and a rebase that stopped on a conflict", () => {
    write("shared", "mine");
    expect(() => git(repo, "merge", "-q", "main")).toThrow();
    git(repo, "add", "shared");
    git(repo, "commit", "-qm", "merged");
    expect(state()).toEqual(["two", ""]);

    git(repo, "checkout", "-q", "-B", "mine", "HEAD^1");
    expect(() => git(repo, "rebase", "-q", "main")).toThrow();
    git(repo, "rebase", "--abort");
    expect(state()).toEqual(["one", ""]);

    expect(() => git(repo, "rebase", "-q", "main")).toThrow();
    fs.writeFileSync(path.join(repo, "shared"), "both");
    git(repo, "add", "shared");
    git(repo, "rebase", "--continue");
    expect(state()).toEqual(["two", ""]);
  });

  it("ends at the rebased branch's own pin", () => {
    git(repo, "checkout", "-q", "-B", "mine", "main~1");
    pin("three");
    git(repo, "rebase", "-q", "main");
    expect(state()).toEqual(["three", ""]);
  });

  it("leaves a registry/ somebody moved or edited", () => {
    git(registry, "checkout", "-q", "three");
    git(repo, "rebase", "-q", "main");
    expect(state()).toEqual(["three", "M registry"]);

    git(repo, "checkout", "-q", "-B", "mine", "main~2");
    git(registry, "checkout", "-q", "one");
    fs.writeFileSync(path.join(registry, "SKILL.md"), "");
    git(repo, "rebase", "-q", "main");
    expect(git(registry, "describe", "--tags")).toBe("one");
  });
});
