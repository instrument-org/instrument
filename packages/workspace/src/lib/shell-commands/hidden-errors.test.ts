import { describe, expect, it } from "vitest";

import { type CommandRun, keptStderr } from "./command-runs";
import { hiddenErrors } from "./hidden-errors";

const run = (
  name: string,
  exitCode: number,
  stderr?: string,
  rest: Partial<CommandRun> = {},
): CommandRun => ({
  count: 1,
  exitCode,
  failed: 1,
  name,
  source: "bundled",
  ...(stderr === undefined ? {} : { stderr }),
  ...rest,
});

const NO_FOLDER = "rg: b: No such file or directory (os error 2)";

describe("hiddenErrors", () => {
  it.each<[string, CommandRun, string]>([
    [
      "each path a search could not open",
      run(
        "rg",
        2,
        `rg: a: No such file or directory (os error 2)\n${NO_FOLDER}`,
      ),
      `rg: a: No such file or directory (os error 2); ${NO_FOLDER}`,
    ],
    [
      "the error a traceback ends with",
      run(
        "python",
        1,
        `Traceback (most recent call last):\n  File "a.py", line 1\nKeyError: 'rows'`,
      ),
      "KeyError: 'rows'",
    ],
    [
      "git's error over the usage that follows it",
      run(
        "git",
        128,
        "fatal: ambiguous argument 'abc': unknown revision\nUse '--' to separate paths",
      ),
      "fatal: ambiguous argument 'abc': unknown revision",
    ],
    [
      "the first and last lines where none says it is an error, the last being it",
      run(
        "pnpm",
        1,
        `$ node find-user.ts\n${"Reading people…\n".repeat(100)}No user sam`,
      ),
      "$ node find-user.ts; No user sam",
    ],
    [
      "the first and last lines, the first being it",
      run(
        "pnpm",
        1,
        `\nUnknown option: 'filtre'\n${"  --filter <name>  Only this one\n".repeat(100)}See https://pnpm.example/filtering`,
      ),
      "Unknown option: 'filtre'; See https://pnpm.example/filtering",
    ],
    [
      "the program's error over a line of its log that opens with its name",
      run(
        "npm",
        1,
        "npm error code E404\nnpm error A full log is in: /tmp/debug.log",
      ),
      "npm error code E404; npm error A full log is in: /tmp/debug.log",
    ],
    [
      "what one of the app's own commands said went wrong, whatever follows it",
      run("instrument", 1, 'instrument app: {\n  "code": 404\n}\nTry it so.', {
        error: '{\n  "code": 404\n}',
      }),
      '{ "code": 404 }',
    ],
  ])("names %s", (_what, { stderr = "", ...row }, error) => {
    expect(hiddenErrors([{ ...row, stderr: keptStderr(stderr) }], "")).toEqual({
      failed: [{ error, exitCode: row.exitCode, name: row.name }],
      more: 0,
    });
  });

  it.each<[string, CommandRun]>([
    ["a run that ended well", { count: 1, name: "rg", source: "bundled" }],
    ["status 1 where it is an answer", run("cmp", 1, "cmp: EOF on a")],
    ["a failure with nothing on stderr", run("ping", 2)],
    [
      "agent-browser, whose failures have their own note",
      run("agent-browser", 1, "✗ no @e1"),
    ],
    [
      "a refusal told as one",
      run("rg", 2, 'rg: ~/A: Permission denied\n"~/A" needs a yes', {
        refused: ['rg: ~/A: Permission denied\n"~/A" needs a yes'],
      }),
    ],
    [
      "folders a find passed over, the first line cut",
      run(
        "find",
        1,
        ' how to let it in.\nfind: macOS itself refused "~/Library/A", not a setting.\nfind: left out 3 folders the person keeps closed',
      ),
    ],
  ])("leaves out %s", (_what, row) => {
    expect(hiddenErrors([row], "").failed).toEqual([]);
  });

  it("leaves out an error the output shows, its end cut off", () => {
    const row = run("rg", 2, `rg: ${"a/".repeat(60)}: No such file`);
    expect(hiddenErrors([row], `rg: ${"a/".repeat(45)}`).failed).toEqual([]);
  });

  it("leaves out an own command's error the output shows over several lines", () => {
    const error = '{\n  "code": 404\n}';
    const row = run("instrument", 1, error, { error });
    expect(hiddenErrors([row], `instrument app: ${error}`).failed).toEqual([]);
  });

  it("names a missing start beside folders a find passed over", () => {
    const row = run(
      "find",
      1,
      "find: ‘b’: No such file or directory\nfind: left out 3 folders the person keeps closed",
    );
    expect(hiddenErrors([row], "").failed.map(({ error }) => error)).toEqual([
      "find: ‘b’: No such file or directory",
    ]);
  });

  it("keeps one call's note short", () => {
    const rows = ["a", "b", "c", "d", "e"].map((name) =>
      run(name, 2, `${name}: ${"x".repeat(400)}: not found`),
    );
    const { failed, more } = hiddenErrors([...rows, ...rows], "");
    expect(failed.map(({ name }) => name)).toEqual(["a", "b", "c"]);
    expect(more).toBe(2);
    for (const { error } of failed) {
      expect(error.length).toBeLessThanOrEqual(201);
      expect(error).toMatch(/^. ?: ?x+…x+: not found$/u);
    }
  });

  it("names a command that left two rows once", () => {
    const error = "ModuleNotFoundError: No module named 'pypdf'";
    expect(
      hiddenErrors([run("python", 1, error), run("python3", 1, error)], "")
        .failed,
    ).toEqual([{ error, exitCode: 1, name: "python3" }]);
  });
});
