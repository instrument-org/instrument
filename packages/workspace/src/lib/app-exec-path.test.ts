// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so `land-checks.sh tests` always runs it.
// turn end: packages/workspace/src/**/*.ts with execPath
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it, vi } from "vitest";

const SRC = path.resolve(import.meta.dirname, "..");

// Reading the whole package on a busy computer outlasts the default 5 s, and
// nothing here waits for an event that could never come.
vi.setConfig({ testTimeout: 30_000 });

/**
 * A read of `process.execPath`, outside a line that is only a comment. The
 * shell's worker sets it to the app's program (`bash-worker/entry.ts`), which
 * is a write and so not one.
 */
const READS_EXEC_PATH = /\bprocess\.execPath\b(?!\s*=[^=])/;

/**
 * execa's `node` option, and `execaNode`, which runs `process.execPath`
 * unless `nodePath` names the program.
 */
const RUNS_AS_NODE = /\bnode:\s*true\b|\bexecaNode\(/;

it("reads the app's own program only through appExecPath", () => {
  const readers = readdirSync(SRC, { recursive: true })
    .map((file) => String(file).split(path.sep).join("/"))
    .filter(
      (file) =>
        /\.(ts|tsx|mts)$/.test(file) &&
        !/\.test\.tsx?$/.test(file) &&
        !file.startsWith("test/") &&
        file !== "lib/app-exec-path.ts",
    )
    .filter((file) => {
      const lines = readFileSync(path.join(SRC, file), "utf8")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line));
      return lines.some(
        (line) =>
          READS_EXEC_PATH.test(line) ||
          (RUNS_AS_NODE.test(line) &&
            !lines.some((other) => /\bnodePath\b/.test(other))),
      );
    });
  expect(readers).toEqual([]);
});
