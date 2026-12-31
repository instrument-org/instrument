// What a session's edits leave wrong that nothing importing them would show,
// so it is fixed while the session still has the change in hand. The shared
// format hook (@instrument-org/agent-hooks) runs it at Stop over the files a
// turn edited.
//
//   node scripts/turn-end.ts --regenerate <file>...
//   node scripts/turn-end.ts <file>...
//
// Prints what is left to fix, and nothing when that is nothing.
//
// A test file says which edits it answers for on a line of its own, and runs
// when an edited file matches, and contains the pattern where one is given:
//
//   // turn end: <glob>[ with <pattern>][, ...]
//
// These are tests that read source as text, which `vitest related` cannot
// trace. `// turn end, regenerating:` is one that holds a file equal to its
// source: --regenerate runs those with -u, as `pnpm fix` does, and rewrites the
// docs/ indexes after an edit under docs/. It goes first, so that no other test
// reads the stale file, and first of all reassembles the app directory after an
// edit under packages/directory/, whose assembled document is gitignored and
// what every test reads. Without the flag the rest run, and the React Compiler
// says what it skips in the edited client files.
//
// A test run past the deadline says nothing: landing and CI run it again. One
// that was to regenerate a file prints a line starting `not-run: ` with the
// command that does it, which agent-hooks passes on as a note, not a problem.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const DEADLINE_MS = 25_000;

type Claim = { glob: string; pattern: RegExp | undefined };
export type TurnEndTest = {
  claims: Claim[];
  file: string;
  regenerates: boolean;
};

const MARK = /^\/\/ turn end(, regenerating)?: (.+)$/m;

/** The test files that answer for edits, read from their own first lines. */
export function turnEndTests(root: string): TurnEndTest[] {
  const found = spawnSync(
    "git",
    [
      "grep",
      "--untracked",
      "-lE",
      "^// turn end(, regenerating)?: ",
      "--",
      "*.test.ts",
      "*.test.tsx",
    ],
    { cwd: root, encoding: "utf8" },
  );
  return found.stdout
    .split("\n")
    .filter(Boolean)
    .flatMap((file) => {
      const [, regenerates, claims] =
        MARK.exec(readFileSync(path.join(root, file), "utf8")) ?? [];
      return claims
        ? [
            {
              claims: claims.split(", ").map((claim) => {
                const [glob = "", pattern] = claim.split(" with ");
                return {
                  glob,
                  pattern: pattern ? new RegExp(pattern) : undefined,
                };
              }),
              file,
              regenerates: regenerates !== undefined,
            },
          ]
        : [];
    });
}

/** Whether any edited file is one the test answers for. */
export function answersFor(
  test: TurnEndTest,
  edited: string[],
  read: (file: string) => string,
) {
  return edited.some((file) =>
    test.claims.some(
      ({ glob, pattern }) =>
        path.matchesGlob(file, glob) && (!pattern || pattern.test(read(file))),
    ),
  );
}

/** Whether a file is one a regenerating test writes: a snapshot of its own, or
 * a file outside src it names. */
export function regeneratedBy(
  test: TurnEndTest,
  file: string,
  read: (file: string) => string,
) {
  const { base, dir } = path.posix.parse(file);
  const name = path.posix.basename(test.file).replace(/\.test\.tsx?$/, "");
  return dir === `${path.posix.dirname(test.file)}/__snapshots__`
    ? base.startsWith(`${name}.`)
    : /^(?:docs|packages\/[^/]+\/system-skills)\//.test(file) &&
        read(test.file).includes(`${base}"`);
}

type Report = {
  testResults?: {
    assertionResults?: {
      failureMessages?: string[];
      fullName: string;
      status: string;
    }[];
    message?: string;
    name: string;
    status: string;
  }[];
};

/** The nearest folder at or above a file with a vitest config, from the root. */
export function packageOf(root: string, file: string) {
  let folder = path.posix.dirname(file);
  while (
    folder !== "." &&
    !existsSync(path.join(root, folder, "vitest.config.ts"))
  ) {
    folder = path.posix.dirname(folder);
  }
  return folder;
}

/** Vitest's words for a test or hook that ran past its own time limit. */
const TIMED_OUT = /^(?:\w*Error: )?(?:Test|Hook) timed out in \d+ms/;

/** Whether a failure says that the computer was busy, as a run stopped at the
 * deadline does. A test past its limit can fail an assertion on its way out, so
 * the first message decides. Landing runs these tests again. */
export const timedOut = ([first]: (string | undefined)[]) =>
  TIMED_OUT.test(first ?? "");

/** What `scripts/docs.ts` printed, less the problems in files with uncommitted
 * edits the turn did not make: a doc another session has half written. */
export function docsProblems(
  printed: string,
  edited: string[],
  uncommitted: string[],
) {
  const others = uncommitted.filter((file) => !edited.includes(file));
  return printed
    .split("\n")
    .filter(
      (line) =>
        line &&
        !/^\d+ problem\(s\) in docs\/\.$/.test(line) &&
        !others.some((file) => line.startsWith(`${file}: `)),
    );
}

/** The line for tests that wrote nothing, as the file they hold may be stale. */
function notRegenerated(root: string, folder: string, files: string[]) {
  // `as`: a package's own manifest; its name is the field read.
  const { name } = JSON.parse(
    readFileSync(path.join(root, folder, "package.json"), "utf8"),
  ) as { name: string };
  const paths = files.map((file) => path.posix.relative(folder, file));
  return `not-run: what your edits regenerate may be stale, so run \`pnpm --filter ${name} exec vitest run ${paths.join(" ")} -u\` and commit what it rewrites`;
}

const opening = (message: string | undefined) =>
  (message ?? "").trim().split("\n").slice(0, 6).join("\n    ");

export function runTests(
  root: string,
  folder: string,
  files: string[],
  update: boolean,
  deadline: number,
) {
  const unfinished = () =>
    update ? [notRegenerated(root, folder, files)] : [];
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    return unfinished();
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), "turn-end-"));
  const outputFile = path.join(scratch, "report.json");
  try {
    spawnSync(
      path.join(root, folder, "node_modules/.bin/vitest"),
      [
        "run",
        ...files.map((file) => path.posix.relative(folder, file)),
        "--maxWorkers=2",
        // Studio's browser project would start Chromium to match these names.
        ...(folder === "apps/studio"
          ? ["--project", "node", "--project", "dom"]
          : []),
        "--reporter=json",
        `--outputFile=${outputFile}`,
        ...(update ? ["-u"] : []),
      ],
      {
        cwd: path.join(root, folder),
        env: { ...process.env, CI: "true" },
        stdio: "ignore",
        timeout: remaining,
      },
    );
    // `as`: vitest's own report; these are the fields read.
    const report = JSON.parse(readFileSync(outputFile, "utf8")) as Report;
    return (report.testResults ?? []).flatMap((result) => {
      const name = path.relative(root, result.name);
      const failed = (result.assertionResults ?? []).filter(
        ({ status }) => status === "failed",
      );
      if (failed.length === 0 && result.status === "failed") {
        return timedOut([result.message])
          ? []
          : [`${name}\n    ${opening(result.message)}`];
      }
      return failed
        .filter((each) => !timedOut(each.failureMessages ?? []))
        .map(
          (each) =>
            `${name} > ${each.fullName}\n    ${opening(each.failureMessages?.[0])}`,
        );
    });
  } catch {
    // Killed at the deadline, or crashed on its own config, so no report.
    return unfinished();
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
}

/** Each changed file's content hash, so a file written again by the run shows. */
function changedFiles(root: string) {
  const names = execFileSync(
    "git",
    [
      "diff",
      "--name-only",
      "HEAD",
      "--",
      "docs",
      "packages/*/system-skills/*",
      "*/__snapshots__/*",
    ],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter((file) => file && existsSync(path.join(root, file)));
  return new Map(
    names.map((file) => [file, readFileSync(path.join(root, file), "utf8")]),
  );
}

if (import.meta.main) {
  const root = path.join(import.meta.dirname, "..");
  const deadline = Date.now() + DEADLINE_MS;
  const update = process.argv[2] === "--regenerate";
  const edited = process.argv
    .slice(update ? 3 : 2)
    .map((file) =>
      path.relative(root, path.resolve(file)).split(path.sep).join("/"),
    )
    .filter(
      (file) => !file.startsWith("..") && existsSync(path.join(root, file)),
    );
  const read = (file: string) => readFileSync(path.join(root, file), "utf8");
  const problems: string[] = [];
  const before = changedFiles(root);

  if (update && edited.some((file) => file.startsWith("packages/directory/"))) {
    const assembled = spawnSync(
      process.execPath,
      ["packages/directory/scripts/assemble-directory.ts"],
      { cwd: root, encoding: "utf8" },
    );
    if (assembled.status !== 0) {
      problems.push(`packages/directory/: ${assembled.stderr.trim()}`);
    }
  }

  const byPackage = new Map<string, string[]>();
  for (const test of turnEndTests(root)) {
    if (test.regenerates === update && answersFor(test, edited, read)) {
      const folder = packageOf(root, test.file);
      byPackage.set(folder, [...(byPackage.get(folder) ?? []), test.file]);
    }
  }
  for (const [folder, files] of byPackage) {
    problems.push(...runTests(root, folder, files, update, deadline));
  }

  if (update && edited.some((file) => file.startsWith("docs/"))) {
    const docs = spawnSync(process.execPath, ["scripts/docs.ts", "--write"], {
      cwd: root,
      encoding: "utf8",
    });
    if (docs.status !== 0) {
      const uncommitted = [
        ["diff", "--name-only", "HEAD"],
        ["ls-files", "--others", "--exclude-standard"],
      ].flatMap((args) =>
        execFileSync("git", args, { cwd: root, encoding: "utf8" }).split("\n"),
      );
      problems.push(
        ...docsProblems(docs.stderr + docs.stdout, edited, uncommitted),
      );
    }
  }

  const client = edited.filter((file) =>
    file.startsWith("apps/studio/src/client/"),
  );
  if (!update && client.length > 0) {
    const skips = spawnSync(
      process.execPath,
      [
        path.join(root, "apps/studio/scripts/react-compiler-skips.ts"),
        ...client.map((file) => path.join(root, file)),
      ],
      { cwd: root, encoding: "utf8", timeout: 20_000 },
    );
    if (skips.stdout) {
      problems.push(...skips.stdout.trim().split("\n"));
    }
  }

  const rewritten = [...changedFiles(root)]
    .filter(
      ([file, text]) => !edited.includes(file) && before.get(file) !== text,
    )
    .map(([file]) => file);
  if (update && rewritten.length > 0) {
    problems.push(
      `Regenerated from what you edited, and part of your change (commit it with the rest): ${rewritten.join(", ")}`,
    );
  }
  if (problems.length > 0) {
    console.log(problems.join("\n"));
  }
}
