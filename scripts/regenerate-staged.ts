// Brings into a commit the files its changes regenerate, so what is derived
// from source lands with the source. The end-of-turn hook (scripts/turn-end.ts)
// rewrites them too, but a session often commits and lands before its turn
// ends.
//
//   node scripts/regenerate-staged.ts <base> <took>   # commit.sh, on its private index
//   node scripts/regenerate-staged.ts --hook          # the pre-commit hook
//
// Reads what the index GIT_INDEX_FILE names, the shared one when unset, holds
// against <base>, runs each `// turn end, regenerating:` test that answers for
// it with -u, and stages what those tests hold. <took> gets the path of each
// file it added, a line each. It prints what it added, and what changed in the
// words and tool definitions the model reads, for the session to judge.
//
// It refuses nothing: a test that still fails is printed and the commit goes
// on. A test is left alone when files it answers for have edits this commit
// leaves out, since what it writes would hold those too; they are often
// another session's.
//
// `git commit -- <path>` builds on a temporary index and leaves the shared one
// with the old text of what was added, so --hook notes each for the post-commit
// hook, which format-staged.sh --after brings up to date.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  answersFor,
  packageOf,
  regeneratedBy,
  runTests,
  turnEndTests,
} from "./turn-end.ts";

const DEADLINE_MS = 25_000;
/** How much of what the model reads differently is printed. */
const SHOWN_LINES = 40;
const SHOWN_WIDTH = 240;

/** The lines a zero-context diff changes, cut to what a session will read. */
export function changedLines(diff: string) {
  const lines = diff
    .split("\n")
    .filter((line) => /^[-+](?![-+]{2} )/.test(line))
    .map((line) =>
      line.length > SHOWN_WIDTH ? `${line.slice(0, SHOWN_WIDTH)}…` : line,
    );
  return lines.length > SHOWN_LINES
    ? [
        ...lines.slice(0, SHOWN_LINES),
        `(${lines.length - SHOWN_LINES} more lines)`,
      ]
    : lines;
}

/** Whether a regenerated file holds what the model is sent. */
const isModelText = (file: string) =>
  /^packages\/workspace\/src\/(?:model-text|tools)\/__snapshots__\//.test(file);

if (import.meta.main) {
  const root = path.join(import.meta.dirname, "..");
  const hook = process.argv[2] === "--hook";
  const base = hook ? "HEAD" : (process.argv[2] ?? "HEAD");
  const took = hook ? undefined : process.argv[3];

  // Git's variables for a hook point every git command at this commit, those
  // the tests run included, so only the ones here are given them.
  const forCommit = { ...process.env };
  for (const name of [
    "GIT_DIR",
    "GIT_INDEX_FILE",
    "GIT_PREFIX",
    "GIT_WORK_TREE",
  ]) {
    delete process.env[name];
  }
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd: root,
      encoding: "utf8",
      env: forCommit,
      maxBuffer: 1 << 28,
    });
  const lines = (text: string) => text.split("\n").filter(Boolean);
  const read = (file: string) =>
    existsSync(path.join(root, file))
      ? readFileSync(path.join(root, file), "utf8")
      : "";

  const staged = lines(
    git("diff", "--cached", "--name-only", "--no-renames", base),
  );
  const due = turnEndTests(root).filter(
    (test) => test.regenerates && answersFor(test, staged, read),
  );
  if (due.length > 0) {
    /** What the working tree has that the commit does not. */
    const leftOut = () => [
      ...lines(git("diff", "--name-only", "--ignore-submodules=untracked")),
      ...lines(git("ls-files", "--others", "--exclude-standard")),
    ];
    const before = leftOut();
    const deadline = Date.now() + DEADLINE_MS;
    const ran = due.filter((test) => {
      const others = before.filter(
        (file) =>
          answersFor(test, [file], read) && !file.includes("/__snapshots__/"),
      );
      if (others.length > 0) {
        console.log(
          `commit: did not run ${test.file}, whose output would hold the uncommitted edits to ${others.slice(0, 3).join(", ")}${others.length > 3 ? ` and ${others.length - 3} more` : ""}; once they are committed, \`pnpm fix\` writes it`,
        );
      }
      return others.length === 0;
    });
    const byPackage = new Map<string, string[]>();
    for (const { file } of ran) {
      const folder = packageOf(root, file);
      byPackage.set(folder, [...(byPackage.get(folder) ?? []), file]);
    }
    for (const [folder, files] of byPackage) {
      for (const problem of runTests(root, folder, files, true, deadline)) {
        console.log(`commit: ${problem}`);
      }
    }

    const added = leftOut().filter((file) =>
      ran.some((test) => regeneratedBy(test, file, read)),
    );
    if (added.length > 0) {
      const notes = added.flatMap((file) => {
        const [mode = "", old = ""] = git("ls-files", "--stage", "--", file)
          .trim()
          .split(/\s/);
        const blob = git("hash-object", "-w", "--", file).trim();
        return old ? [`${mode} ${old} ${blob}\t${file}\n`] : [];
      });
      git("update-index", "--add", "--", ...added);
      if (hook) {
        // Where format-staged.sh keeps what a commit's hooks wrote, by the git
        // process both hooks are children of.
        const dir = git("rev-parse", "--path-format=absolute", "--git-dir");
        writeFileSync(
          path.join(
            dir.trim(),
            `format-staged.${process.env.COMMIT_PID ?? ""}`,
          ),
          notes.join(""),
        );
      }
      console.log(
        `commit: also took what your change regenerates: ${added.join(", ")}`,
      );
    }
    if (took) {
      writeFileSync(took, added.map((file) => `${file}\n`).join(""));
    }

    const modelText = lines(
      git("diff", "--cached", "--name-only", base),
    ).filter(isModelText);
    if (modelText.length > 0) {
      const changes = changedLines(
        git("diff", "--cached", "--unified=0", base, "--", ...modelText),
      );
      console.log(
        `commit: the model now reads this differently; check it is what you meant:\n${changes.map((line) => `  ${line}`).join("\n")}`,
      );
    }
  }
}
