import { describe, expect, it } from "vitest";

import { runProgram } from "./program-runner";

const node = (
  script: string,
  extra: { input?: string; timeoutMs?: number } = {},
) =>
  runProgram({
    args: ["-e", script],
    env: { PATH: process.env.PATH },
    file: process.execPath,
    ...extra,
  });

describe("runProgram", () => {
  it("answers with what the program wrote, in the order it wrote it", async () => {
    expect(
      await node(
        "process.stdout.write('out\\n'); setTimeout(() => process.stderr.write('err\\n'), 20)",
      ),
    ).toEqual({ all: "out\nerr", exitCode: 0, stdout: "out" });
  });

  it("hands it what it reads", async () => {
    const result = await node(
      "let text = ''; process.stdin.on('data', (c) => text += c).on('end', () => process.stdout.write(text.toUpperCase()))",
      { input: "pins" },
    );
    expect(result.stdout).toBe("PINS");
  });

  it("says how it failed", async () => {
    const result = await node("process.exit(3)");
    expect(result.exitCode).toBe(3);
    expect(result.shortMessage).toMatch(/exit code 3/);
  });

  it("ends one that runs past its time", async () => {
    const result = await node("setTimeout(() => {}, 60_000)", {
      timeoutMs: 100,
    });
    expect(result.exitCode).toBeUndefined();
    expect(result.shortMessage).toMatch(/timed out after 100 milliseconds/);
  });

  it("answers for a program that is not there", async () => {
    const result = await runProgram({
      args: [],
      env: {},
      file: "/no/such/program",
    });
    expect(result.exitCode).toBeUndefined();
    expect(result.shortMessage).toMatch(/ENOENT/);
  });
});
