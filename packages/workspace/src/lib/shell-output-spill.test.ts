import { describe, expect, it } from "vitest";

import { keptStderr } from "./shell-commands/command-runs";
import { spillLargeOutput } from "./shell-output-spill";

const result = {
  env: {},
  exitCode: 1,
  stderr: "e".repeat(2000),
  stdout: "o\n".repeat(20_000),
};

describe("a command's output spilled in the shell", () => {
  it("is written whole and sent as its head, tail and counts", async () => {
    const written: string[] = [];
    const sent = await spillLargeOutput(
      result,
      (output) => {
        written.push(output);
        return Promise.resolve();
      },
      { overBytes: 1024 },
    );
    expect(written).toEqual([`${result.stdout}\n${result.stderr}`]);
    expect(Buffer.byteLength(sent.stdout)).toBeLessThan(21 * 1024);
    expect(sent.stderr).toBe(keptStderr(result.stderr));
    expect(sent.spilled).toMatchObject({
      totalBytes: 42_001,
      totalLines: 20_002,
    });
  });

  it("keeps only the start and end of the stderr joined into stdout", async () => {
    const sent = await spillLargeOutput(
      { ...result, joinedStderr: "j".repeat(2000) },
      () => Promise.resolve(),
      { overBytes: 1024 },
    );
    expect(sent.joinedStderr).toBe(keptStderr("j".repeat(2000)));
  });

  it("comes back as it was under the bound, or where the write fails", async () => {
    const write = () => Promise.reject(new Error("disk full"));
    expect({
      failed: await spillLargeOutput(result, write, { overBytes: 1024 }),
      under: await spillLargeOutput(result, write),
    }).toEqual({ failed: result, under: result });
  });
});
