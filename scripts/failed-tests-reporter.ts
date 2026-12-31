// A Vitest reporter for runs outside CI. Vitest prints why a test failed on
// the lines after the one that names it, which `grep FAIL` and a short `tail`
// both drop. This ends a failed run with one line per failure that holds the
// file, the test and the reason, and the path of a file with every failure in
// full. Its lines have the marks Vitest's own do, FAIL, × and Tests, so a
// filter that keeps those keeps these.
import fs from "node:fs";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { Reporter, SerializedError, TestModule } from "vitest/node";

const FOLDER = path.join(import.meta.dirname, "../.tmp/failed-tests");
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LINES = 10;
const MAX_REASON = 300;

type Failure = { errors: readonly SerializedError[]; name: string };

export class FailedTestsReporter implements Reporter {
  onTestRunEnd(
    testModules: readonly TestModule[],
    unhandledErrors: readonly SerializedError[],
  ) {
    const failures = [
      // First, since no test's name leads to one.
      ...unhandledErrors.map((error) => ({
        errors: [error],
        name: "outside any test",
      })),
      ...testModules.flatMap(failuresIn),
    ];
    if (failures.length === 0) {
      return;
    }
    const lines = failures.slice(0, MAX_LINES).map(failureLine);
    if (failures.length > MAX_LINES) {
      lines.push(` FAIL  and ${failures.length - MAX_LINES} more`);
    }
    const file = writeInFull(failures);
    console.log(
      [...lines, `      Tests  failures in full: ${file}`, ""].join("\n"),
    );
  }
}

/** A module or suite has errors of its own when an import or a hook failed. */
function failuresIn(testModule: TestModule): Failure[] {
  const file = testModule.relativeModuleId;
  return [
    { errors: testModule.errors(), name: file },
    ...[...testModule.children.allSuites()].map((suite) => ({
      errors: suite.errors(),
      name: `${file} > ${suite.fullName}`,
    })),
    ...[...testModule.children.allTests("failed")].map((testCase) => ({
      errors: testCase.result().errors ?? [],
      name: `${file} > ${testCase.fullName}`,
    })),
  ].filter(({ errors }) => errors.length > 0);
}

function failureLine({ errors, name }: Failure) {
  const [error] = errors;
  const reason = onOneLine(error?.message ?? "").slice(0, MAX_REASON);
  // The test's own line where the stack has one, over a helper's.
  const frames = error?.stacks ?? [];
  const frame =
    frames.find((each) => /\.test(-d)?\.tsx?$/.test(each.file)) ?? frames[0];
  const at = frame ? ` (${path.basename(frame.file)}:${frame.line})` : "";
  return ` FAIL  × ${onOneLine(name)}: ${reason || (error?.name ?? "no message")}${at}`;
}

function onOneLine(text: string) {
  return stripVTControlCharacters(text).replaceAll(/\s+/g, " ").trim();
}

function writeInFull(failures: Failure[]) {
  fs.mkdirSync(FOLDER, { recursive: true });
  for (const name of fs.readdirSync(FOLDER)) {
    const old = path.join(FOLDER, name);
    const stat = fs.statSync(old, { throwIfNoEntry: false });
    if (stat && Date.now() - stat.mtimeMs > DAY_MS) {
      fs.rmSync(old, { force: true });
    }
  }
  const file = path.join(FOLDER, `${process.pid}.txt`);
  const text = failures
    .map(({ errors, name }) =>
      [`FAIL ${name}`, ...errors.map(errorInFull)].join("\n\n"),
    )
    .join("\n\n\n");
  fs.writeFileSync(file, `${stripVTControlCharacters(text)}\n`);
  return file;
}

function errorInFull(error: SerializedError & { diff?: string }): string {
  return [
    `${error.name ?? "Error"}: ${error.message}`,
    error.diff,
    error.stacks
      ?.filter((frame) => !frame.file.includes("/node_modules/"))
      .map((frame) => `  at ${frame.file}:${frame.line}:${frame.column}`)
      .join("\n"),
    error.cause && errorInFull(error.cause),
  ]
    .filter(Boolean)
    .join("\n\n");
}
