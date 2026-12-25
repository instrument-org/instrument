import {
  HOST_WATCHDOG_NOTE,
  type HostWatchdogNote,
} from "@instrument-org/workspace/workspace-host-protocol";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";

import { followHostStderr, lastHostLines } from "./workspace-host-stderr";

describe("the host's stderr", () => {
  it("logs each line as it ends, keeps the last ones, and logs a last line with no end", async () => {
    const stderr = new PassThrough();
    const logged: string[] = [];
    followHostStderr(stderr, {
      log: (line) => logged.push(line),
      note: () => undefined,
    });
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

  it("hands each of the watchdog's notes on, and logs and keeps it in words", async () => {
    const stderr = new PassThrough();
    const logged: string[] = [];
    const notes: HostWatchdogNote[] = [];
    followHostStderr(stderr, {
      log: (line) => logged.push(line),
      note: (note) => notes.push(note),
    });
    const held = { heldMs: 5_200, inspecting: true };
    const stack = {
      heldMs: 20_000,
      inspecting: false,
      stack: {
        frames: ["hold (workspace-host.js:12:3)", "run (index.mjs:4:5)"],
        waitedMs: 2,
      },
    };
    stderr.write(`${HOST_WATCHDOG_NOTE}${JSON.stringify(held)}\n`);
    stderr.write(`${HOST_WATCHDOG_NOTE}${JSON.stringify(stack)}\n`);
    stderr.end(`${HOST_WATCHDOG_NOTE}{"heldMs":"soon"}\n`);
    await new Promise((resolve) => stderr.on("end", resolve));

    expect(notes).toEqual([held, stack]);
    expect(logged).toEqual([
      "Host thread held for 5 s, with its inspector open",
      "Host thread held for 20 s; stack: hold (workspace-host.js:12:3) < run (index.mjs:4:5)",
      `${HOST_WATCHDOG_NOTE}{"heldMs":"soon"}`,
    ]);
    expect(lastHostLines().at(-2)).toBe(logged[1]);
  });
});
