import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { changedLines } from "./regenerate-staged.ts";

// Stands in for Vitest: writes the list from the source, and the report.
const vitest = `#!/usr/bin/env bash
sed 's/^/listed /' src/names.ts > ../../docs/names.md
for arg in "$@"; do
  [[ "$arg" != --outputFile=* ]] || echo '{"testResults":[]}' > "\${arg#--outputFile=}"
done
`;

describe.skipIf(process.platform === "win32")("regenerate-staged.ts", () => {
  let repo: string;
  // Without the variables git sets for a hook, which would point these
  // commands at the repository being committed to.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { cwd: repo, encoding: "utf8", env });
  const git = (...args: string[]) =>
    run("git", "-c", "user.name=a", "-c", "user.email=a@b.c", ...args);
  const write = (file: string, text: string, mode?: number) => {
    const full = path.join(repo, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text, { mode });
  };
  const regenerate = () => run("node", "scripts/regenerate-staged.ts", "HEAD");

  beforeEach(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "regenerate-staged-"));
    for (const script of ["regenerate-staged.ts", "turn-end.ts"]) {
      write(
        `scripts/${script}`,
        fs.readFileSync(path.join(import.meta.dirname, script), "utf8"),
      );
    }
    write(".gitignore", "node_modules\n");
    write("packages/a/package.json", `{ "name": "a" }`);
    write("packages/a/vitest.config.ts", "");
    write("packages/a/node_modules/.bin/vitest", vitest, 0o755);
    write(
      "packages/a/src/names.test.ts",
      `// turn end, regenerating: packages/a/src/{names,more}.ts\nconst LIST = "../../../docs/names.md";\n`,
    );
    write("packages/a/src/names.ts", "one\n");
    write("packages/a/src/more.ts", "");
    write("docs/names.md", "listed one\n");
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "a");
  });
  afterEach(() => {
    fs.rmSync(repo, { force: true, recursive: true });
  });

  it("stages the file a staged change regenerates, and says so", () => {
    write("packages/a/src/names.ts", "two\n");
    git("add", "packages/a/src/names.ts");
    expect(regenerate()).toBe(
      "commit: also took what your change regenerates: docs/names.md\n",
    );
    expect(git("show", ":docs/names.md")).toBe("listed two\n");
  });

  it("stages one that was regenerated earlier and left out of the commit", () => {
    write("packages/a/src/names.ts", "two\n");
    write("docs/names.md", "listed two\n");
    git("add", "packages/a/src/names.ts");
    regenerate();
    expect(git("show", ":docs/names.md")).toBe("listed two\n");
  });

  it("leaves the file alone when an edit it would hold is not in the commit", () => {
    write("packages/a/src/names.ts", "two\n");
    write("packages/a/src/more.ts", "another session's\n");
    git("add", "packages/a/src/names.ts");
    expect(regenerate()).toContain(
      "would hold the uncommitted edits to packages/a/src/more.ts",
    );
    expect(git("diff", "--name-only", "HEAD", "--", "docs")).toBe("");
  });

  it("runs nothing for a change no test answers for", () => {
    write("docs/other.md", "x\n");
    git("add", "docs/other.md");
    expect(regenerate()).toBe("");
  });
});

it("prints a diff's changed lines, cut to a length a session reads", () => {
  const added = Array.from({ length: 45 }, (_, at) => `+line ${at}`);
  const shown = changedLines(
    ["--- a/x", "+++ b/x", "@@ -1 +1 @@", `-${"a".repeat(300)}`, ...added].join(
      "\n",
    ),
  );
  expect(shown).toHaveLength(41);
  expect(shown[0]).toBe(`-${"a".repeat(239)}…`);
  expect(shown.at(-1)).toBe("(6 more lines)");
});
