// Runs scripts/land.sh for real, several landings at once, in throwaway
// repositories: a bare origin, a primary checkout on main and one worktree per
// branch. The repo's checks are replaced by a stub that records each run and
// fails on cue, so what is tested is the queue and the batches.
import { execFileSync, spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, test } from "vitest";

const scripts = import.meta.dirname;
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

// Runs once per check; `broken*` files fail any check, and clash-a with
// clash-b fails only the two together.
const stubChecks = `#!/usr/bin/env bash
set -euo pipefail
[[ "$1" == preview ]] && exit 0
changed=$(git diff --name-only "$2"...HEAD | tr '\\n' ' ')
echo "$1 $(git branch --show-current): $changed" >> "$LAND_TEST_LOG"
sleep "\${LAND_TEST_CHECK_SECONDS:-0}"
if grep -q 'broken' <<< "$changed"; then echo "stub: broken" >&2; exit 1; fi
if [[ -f clash-a && -f clash-b ]]; then echo "stub: clash" >&2; exit 1; fi
`;

function makeRepo() {
  const root = mkdtempSync(path.join(tmpdir(), "land-test-"));
  roots.push(root);
  const emptyConfig = path.join(root, "gitconfig");
  writeFileSync(emptyConfig, "");
  const log = path.join(root, "checks.log");
  writeFileSync(log, "");
  // The developer's own git config (signing, hooks) stays out.
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    LAND_TEST_LOG: log,
    LAND_POLL_SECONDS: "1",
  };
  const main = path.join(root, "main");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

  git(root, "init", "--quiet", "--bare", "-b", "main", "origin.git");
  git(root, "init", "--quiet", "-b", "main", "main");
  git(main, "config", "user.name", "test");
  git(main, "config", "user.email", "test@example.com");
  git(main, "remote", "add", "origin", path.join(root, "origin.git"));
  mkdirSync(path.join(main, "scripts"));
  for (const file of ["land.sh", "check-slots.sh"]) {
    copyFileSync(path.join(scripts, file), path.join(main, "scripts", file));
  }
  writeFileSync(path.join(main, "scripts/land-checks.sh"), stubChecks, {
    mode: 0o755,
  });
  writeFileSync(path.join(main, ".gitignore"), "node_modules\n");
  writeFileSync(path.join(main, "README"), "one\ntwo\nthree\n");
  git(main, "add", ".");
  git(main, "commit", "--quiet", "-m", "start");
  git(main, "push", "--quiet", "-u", "origin", "main");

  const commit = (cwd: string, files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      writeFileSync(path.join(cwd, file), text);
    }
    git(cwd, "add", ...Object.keys(files));
    git(cwd, "commit", "--quiet", "-m", `add ${Object.keys(files).join(" ")}`);
  };

  const branch = (name: string, files: Record<string, string>) => {
    const tree = path.join(root, name);
    git(main, "worktree", "add", "--quiet", "-b", name, tree, "main");
    mkdirSync(path.join(tree, "node_modules"));
    commit(tree, files);
    return tree;
  };

  const land = (
    name: string,
    { args = [] as string[], checkSeconds = 0 } = {},
  ) =>
    new Promise<{ name: string; code: number | null; out: string }>(
      (resolve) => {
        const child = spawn("bash", ["scripts/land.sh", ...args], {
          cwd: path.join(root, name),
          env: { ...env, LAND_TEST_CHECK_SECONDS: String(checkSeconds) },
        });
        let out = "";
        child.stdout.on("data", (data: Buffer) => (out += data.toString()));
        child.stderr.on("data", (data: Buffer) => (out += data.toString()));
        child.on("close", (code) => resolve({ name, code, out }));
      },
    );

  const checks = () => readFileSync(log, "utf8").trim().split("\n");

  // Waits until a landing is in its checks, so the ones started next queue.
  const checking = async (name: string) => {
    for (let i = 0; i < 200; i++) {
      if (checks().some((line) => line.includes(` ${name}:`))) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`${name} never started its checks`);
  };

  const onMain = (file: string) =>
    git(main, "ls-tree", "--name-only", "main", "--", file) === file;

  const queueLeft = () => {
    const queue = path.join(main, ".git/land-queue");
    return existsSync(queue) ? readdirSync(queue) : [];
  };

  return {
    root,
    main,
    git,
    commit,
    branch,
    land,
    checks,
    checking,
    onMain,
    queueLeft,
  };
}

test.concurrent("lands the branches waiting behind a landing as one batch", async () => {
  const repo = makeRepo();
  repo.branch("first", { "first.txt": "1" });
  for (const name of ["b", "c", "d", "solo"]) {
    repo.branch(name, { [`${name}.txt`]: name });
  }

  const first = repo.land("first", { checkSeconds: 3 });
  await repo.checking("first");
  const rest = await Promise.all([
    repo.land("b"),
    repo.land("c"),
    repo.land("d"),
    repo.land("solo", { args: ["--alone"] }),
  ]);
  const results = [await first, ...rest];

  for (const { name, code, out } of results) {
    expect(code, `${name}:\n${out}`).toBe(0);
    expect(repo.onMain(`${name}.txt`)).toBe(true);
  }
  // first alone, solo alone, and b, c and d together.
  const runs = repo.checks();
  expect(runs).toHaveLength(3);
  expect(runs.filter((line) => /b\.txt c\.txt d\.txt/.test(line))).toHaveLength(
    1,
  );
  expect(
    results.filter(({ out }) => out.includes("batch; main is at")),
  ).toHaveLength(2);
  expect(repo.git(repo.main, "rev-parse", "origin/main")).toBe(
    repo.git(repo.main, "rev-parse", "main"),
  );
  expect(repo.git(repo.main, "worktree", "list").split("\n")).toHaveLength(1);
  expect(repo.queueLeft()).toEqual([]);
}, 60_000);

test.concurrent("a batch that fails its checks lands each branch alone", async () => {
  const repo = makeRepo();
  repo.branch("first", { "first.txt": "1" });
  repo.branch("good", { "good.txt": "g" });
  repo.branch("bad", { "broken.txt": "x" });

  const first = repo.land("first", { checkSeconds: 3 });
  await repo.checking("first");
  const [good, bad] = await Promise.all([repo.land("good"), repo.land("bad")]);
  expect((await first).code).toBe(0);

  expect(good).toMatchObject({ code: 0 });
  expect(bad.code).not.toBe(0);
  expect(bad.out).toContain("the checks failed");
  expect(repo.onMain("good.txt")).toBe(true);
  expect(repo.onMain("broken.txt")).toBe(false);
  // first, the batch, then good and bad each alone.
  expect(repo.checks()).toHaveLength(4);
  expect(existsSync(path.join(repo.root, "bad"))).toBe(true);
  expect(repo.queueLeft()).toEqual([]);
}, 60_000);

test.concurrent("two branches that only fail together land one of them", async () => {
  const repo = makeRepo();
  repo.branch("first", { "first.txt": "1" });
  repo.branch("a", { "clash-a": "a" });
  repo.branch("b", { "clash-b": "b" });

  const first = repo.land("first", { checkSeconds: 3 });
  await repo.checking("first");
  const results = await Promise.all([repo.land("a"), repo.land("b")]);
  expect((await first).code).toBe(0);

  expect(results.map(({ code }) => code === 0).sort()).toEqual([false, true]);
  expect(repo.onMain("clash-a") !== repo.onMain("clash-b")).toBe(true);
}, 60_000);

test.concurrent("a branch whose commits conflict with the batch lands alone", async () => {
  const repo = makeRepo();
  repo.branch("first", { "first.txt": "1" });
  repo.branch("left", { README: "one\nleft\nthree\n" });
  repo.branch("right", { README: "one\nright\nthree\n" });

  const first = repo.land("first", { checkSeconds: 3 });
  await repo.checking("first");
  const results = await Promise.all([repo.land("left"), repo.land("right")]);
  expect((await first).code).toBe(0);

  const [landed, refused] =
    results[0].code === 0 ? results : [results[1], results[0]];
  expect(landed).toMatchObject({ code: 0 });
  expect(refused.code).not.toBe(0);
  expect(landed.out).toContain(`left ${refused.name} out of the batch`);
  expect(refused.out).toContain("stopped on a conflict");
}, 60_000);

test.concurrent("main moving during the checks is rebased onto and checked again", async () => {
  const repo = makeRepo();
  repo.branch("first", { "first.txt": "1" });

  const first = repo.land("first", { checkSeconds: 3 });
  await repo.checking("first");
  repo.commit(repo.main, { "elsewhere.txt": "e" });
  const result = await first;

  expect(result).toMatchObject({ code: 0 });
  expect(result.out).toContain("main moved; checking types again");
  expect(repo.onMain("elsewhere.txt") && repo.onMain("first.txt")).toBe(true);
  expect(repo.checks().map((line) => line.split(" ")[0])).toEqual([
    "all",
    "types",
  ]);
}, 60_000);
