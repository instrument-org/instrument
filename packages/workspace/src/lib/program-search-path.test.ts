// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so `land-checks.sh tests` always runs it.
// turn end: packages/workspace/src/**/*.ts with process\.env|child_process|execa
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bareNameSpawns } from "../test/helpers/bare-name-spawns";
import { programEnv, setProgramSearchPath } from "./program-search-path";

const SRC = path.resolve(import.meta.dirname, "..");

// Reading the whole package on a busy computer outlasts the default 5 s, and
// nothing here waits for an event that could never come.
vi.setConfig({ testTimeout: 30_000 });

/** The package's own source files, by path under `src/`, tests left out. */
function sourceFiles(): string[] {
  return readdirSync(SRC, { recursive: true })
    .map((file) => String(file).split(path.sep).join("/"))
    .filter(
      (file) =>
        /\.(ts|tsx|mts)$/.test(file) &&
        !/\.test\.tsx?$/.test(file) &&
        !file.startsWith("test/"),
    );
}

/**
 * Programs the package may start by a bare name with no `env`, as
 * `<path under src/>: <program>`, each found in a folder the PATH the app is
 * launched with always has. Everything else is started by its whole path or
 * with the PATH programs run with (`programEnv`).
 */
const BARE_NAMES_ALLOWED = new Set<string>([]);

/**
 * Where the package may read or write `process.env.PATH`, by path under
 * `src/`. The shell's worker entry sets its own thread's PATH from each
 * command (`bash-worker/entry.ts`), which every reader there then reads, and
 * the script `bin-programs.ts` writes runs as a program of the agent's
 * command, reading that command's PATH.
 */
const ALLOWED = new Set([
  "lib/program-search-path.ts",
  "lib/bash-worker/entry.ts",
  "lib/bin-programs.ts",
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
    const readers = sourceFiles()
      .filter((file) => !ALLOWED.has(file))
      .filter((file) =>
        READS_PATH.test(readFileSync(path.join(SRC, file), "utf8")),
      );
    expect(readers).toEqual([]);
  });

  it("is given to every program started by a bare name", () => {
    const started = sourceFiles().flatMap((file) =>
      bareNameSpawns(readFileSync(path.join(SRC, file), "utf8")).map(
        ({ line, program }) => ({ file, line, program }),
      ),
    );
    expect(
      started.filter(
        ({ file, program }) => !BARE_NAMES_ALLOWED.has(`${file}: ${program}`),
      ),
    ).toEqual([]);
  });
});

describe("bareNameSpawns", () => {
  it("finds a bare name started with no env, however the file names the call", () => {
    const source = [
      'import { execFile, spawn } from "node:child_process";',
      "const run = promisify(execFile);",
      'spawn("du", ["-sk", dir]);',
      'await run("ioreg", [',
      "  // the machine's own",
      "]);",
      'spawn("du", ["-sk", dir], { env: programEnv() });',
      'spawn("/usr/bin/du", ["-sk", dir]);',
      'execSync(["dbus-send --session", method].join(" "));',
      'execFile("getfattr", [process.env.HOME], { timeout: 5000 });',
    ].join("\n");
    expect(bareNameSpawns(source)).toMatchInlineSnapshot(`
      [
        {
          "line": 3,
          "program": "du",
        },
        {
          "line": 4,
          "program": "ioreg",
        },
        {
          "line": 9,
          "program": "dbus-send",
        },
        {
          "line": 10,
          "program": "getfattr",
        },
      ]
    `);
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
