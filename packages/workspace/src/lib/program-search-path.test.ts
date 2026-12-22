// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so scripts/land.sh always runs it.
// turn end: packages/workspace/src/**/*.ts with process\.env
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { programEnv, setProgramSearchPath } from "./program-search-path";

const SRC = path.resolve(import.meta.dirname, "..");

/**
 * Where the package may read or write `process.env.PATH`, by path under
 * `src/`. The shell's worker entry sets its own thread's PATH from each
 * command (`bash-worker/entry.ts`), which every reader there then reads.
 */
const ALLOWED = new Set([
  "lib/program-search-path.ts",
  "lib/bash-worker/entry.ts",
]);

/**
 * `process.env.PATH` in any spelling, and the app's whole environment handed
 * to `inheritedEnv`, whose PATH would be the launch PATH rather than the one
 * programs run with.
 */
const READS_PATH =
  /process\.env(\.PATH\b|\[\s*["'`]PATH["'`]\s*\])|inheritedEnv\(\s*process\.env\b/;

describe("the PATH programs run with", () => {
  it("is read only through programSearchPath", () => {
    const readers = readdirSync(SRC, { recursive: true })
      .map((file) => String(file).split(path.sep).join("/"))
      .filter(
        (file) =>
          /\.(ts|tsx|mts)$/.test(file) &&
          !/\.test\.tsx?$/.test(file) &&
          !file.startsWith("test/") &&
          !ALLOWED.has(file),
      )
      .filter((file) =>
        READS_PATH.test(readFileSync(path.join(SRC, file), "utf8")),
      );
    expect(readers).toEqual([]);
  });
});

describe("programEnv", () => {
  const launched = { Path: process.env.Path, PATH: process.env.PATH };

  afterEach(() => {
    for (const [name, value] of Object.entries(launched)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  // Run where the environment's names keep their case, so `Path` stands for
  // how Windows spells it.
  it.skipIf(process.platform === "win32")(
    "sets the PATH under the name the environment spells it with",
    () => {
      delete process.env.PATH;
      process.env.Path = "/launched";
      setProgramSearchPath("/app/bin:/launched");
      const env = programEnv();
      expect(env.Path).toBe("/app/bin:/launched");
      expect(env.PATH).toBeUndefined();
    },
  );
});
