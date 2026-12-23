import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.join(import.meta.dirname, "lint-staged.sh");

// Stands in for oxlint: refuses a file that says `debugger`, and fails to
// start over one named broken.ts.
const linter = `#!/usr/bin/env bash
status=0
[[ "$*" != *broken.ts* ]] || { echo "Failed to parse"; exit 1; }
for file in "$@"; do
  [[ "$file" == --* ]] || ! grep -q debugger "$file" || { echo "$file:1:1: error no-debugger"; status=1; }
done
exit $status
`;

describe.skipIf(process.platform === "win32")("lint-staged.sh", () => {
  let repo: string;
  // Without the variables git sets for a hook, which would point these
  // commands at the repository being committed to.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !key.startsWith("GIT_") && key !== "COMMIT_ALLOW",
    ),
  );
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=a", "-c", "user.email=a@b.c", ...args],
      {
        cwd: repo,
        env,
      },
    );
  const write = (file: string, text: string) => {
    fs.writeFileSync(path.join(repo, file), text);
  };
  const lint = (extra: Record<string, string> = {}) => {
    const run = spawnSync(script, [], {
      cwd: repo,
      encoding: "utf8",
      env: { ...env, ...extra },
    });
    return {
      bad: run.stderr.match(/^.+(?=:1:1: error)/gm) ?? [],
      status: run.status,
    };
  };

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "lint-staged-"));
    fs.mkdirSync(path.join(repo, "node_modules/.bin"), { recursive: true });
    fs.writeFileSync(path.join(repo, "node_modules/.bin/oxlint"), linter, {
      mode: 0o755,
    });
    git("init", "-q");
    write("old.ts", "debugger;\n");
    write("edited.ts", "1;\n");
    git("add", "old.ts", "edited.ts");
    git("commit", "-qm", "start");
  });
  afterEach(() => {
    fs.rmSync(repo, { force: true, recursive: true });
  });

  it("refuses an error in a file the commit adds or changes, and no other", () => {
    write("a file.ts", "debugger;\n");
    write("edited.ts", "debugger;\n");
    write("notes.md", "debugger\n");
    write("unstaged.ts", "debugger;\n");
    git("add", "a file.ts", "edited.ts", "notes.md");
    expect(lint()).toEqual({
      bad: ["a file.ts", "edited.ts"],
      status: 1,
    });
    expect(lint({ COMMIT_ALLOW: "lint" })).toEqual({ bad: [], status: 0 });
  });

  it("does not judge a file by a working copy the commit does not hold", () => {
    write("edited.ts", "2;\n");
    git("add", "edited.ts");
    write("edited.ts", "debugger;\n");
    expect(lint()).toEqual({ bad: [], status: 0 });
  });

  it("lets a commit through when the linter cannot run", () => {
    write("broken.ts", "1;\n");
    git("add", "broken.ts");
    expect(lint()).toEqual({ bad: [], status: 0 });
  });
});
