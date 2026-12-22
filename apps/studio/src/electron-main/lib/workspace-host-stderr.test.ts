import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";

import { followHostStderr, lastHostLines } from "./workspace-host-stderr";

describe("the host's stderr", () => {
  it("logs each line as it ends, keeps the last ones, and logs a last line with no end", async () => {
    const stderr = new PassThrough();
    const logged: string[] = [];
    followHostStderr(stderr, (line) => logged.push(line));
    stderr.write("<--- Last few GCs --->\n\nFATAL ERROR: Reached heap ");
    stderr.write("limit Allocation failed\r\n");
    for (let line = 0; line < 40; line++) {
      stderr.write(`line ${line}\n`);
    }
    stderr.end("abort");
    await new Promise((resolve) => stderr.on("end", resolve));

    expect(logged.slice(0, 2)).toEqual([
      "<--- Last few GCs --->",
      "FATAL ERROR: Reached heap limit Allocation failed",
    ]);
    expect(logged.at(-1)).toBe("abort");
    expect(lastHostLines()).toHaveLength(30);
    expect(lastHostLines().at(-1)).toBe("abort");
    expect(lastHostLines()[0]).toBe("line 11");
  });
});
