import { describe, expect, it } from "vitest";

import {
  createStackWatch,
  describeStack,
  framesOfStack,
} from "./main-thread-stacks";

describe("createStackWatch", () => {
  it("sleeps until main would be late while main keeps time", () => {
    const watch = createStackWatch();
    // Main beat 40 ms ago, so it is late 310 ms from now.
    expect(watch.check({ at: 1_040, beatAt: 1_000, beats: 7 })).toEqual({
      againInMs: 310,
      take: false,
    });
    // On time again: main has beaten three times since.
    expect(watch.check({ at: 1_350, beatAt: 1_300, beats: 10 })).toEqual({
      againInMs: 300,
      take: false,
    });
  });

  it("asks for one stack a stall, when main is late enough to be logged", () => {
    const watch = createStackWatch();
    watch.check({ at: 1_000, beatAt: 1_000, beats: 7 });
    expect(watch.check({ at: 1_350, beatAt: 1_000, beats: 7 })).toEqual({
      againInMs: 350,
      take: true,
    });
    // Still stuck at the same count.
    expect(watch.check({ at: 1_700, beatAt: 1_000, beats: 7 }).take).toBe(
      false,
    );
    // Back, then stuck again at another count.
    expect(watch.check({ at: 2_050, beatAt: 2_000, beats: 8 }).take).toBe(
      false,
    );
    expect(watch.check({ at: 2_350, beatAt: 2_000, beats: 8 }).take).toBe(true);
  });

  it("takes no stack when its own check came late, the whole process held", () => {
    const watch = createStackWatch();
    watch.check({ at: 1_000, beatAt: 1_000, beats: 7 });
    // The computer slept: the check due at 1,350 ran ten minutes on.
    expect(watch.check({ at: 601_350, beatAt: 1_000, beats: 7 }).take).toBe(
      false,
    );
    // Main beats after the wake, and a stall after that is asked about.
    watch.check({ at: 601_700, beatAt: 601_690, beats: 8 });
    expect(watch.check({ at: 602_040, beatAt: 601_690, beats: 8 }).take).toBe(
      true,
    );
  });
});

describe("framesOfStack", () => {
  it("keeps names and the bundle's own places, and no folder", () => {
    expect(
      framesOfStack(
        [
          "Error",
          "    at <anonymous>:1:1",
          "    at readChat (file:///Users/mac-user/Applications/Instrument.app/Contents/Resources/app.asar/out/main/index.js:4812:27)",
          "    at Object.readFileSync (node:fs:441:20)",
          "    at new Database (/Users/mac-user/code/app/node_modules/.pnpm/better-sqlite3@12.4.1/node_modules/better-sqlite3/lib/database.js:65:13)",
          "    at C:\\Users\\windows-user\\AppData\\Local\\Programs\\Instrument\\resources\\app.asar\\out\\main\\chunks\\tools-BxK2.js:9:120",
          "    at process.getStderr [as stderr] (node:internal/bootstrap/switches/is_main_thread:173:19)",
          "    at async Promise.all (index 0)",
          "    at async listChats (file:///Users/mac-user/Applications/Instrument.app/Contents/Resources/app.asar/out/main/index.js:5120:5)",
        ].join("\n"),
      ),
    ).toMatchInlineSnapshot(`
      [
        "<anonymous>:1:1",
        "readChat (index.js:4812:27)",
        "Object.readFileSync (node:fs:441:20)",
        "new Database (better-sqlite3/lib/database.js:65:13)",
        "tools-BxK2.js:9:120",
        "process.getStderr [as stderr] (node:internal/bootstrap/switches/is_main_thread:173:19)",
        "Promise.all (index 0)",
        "listChats (index.js:5120:5)",
      ]
    `);
  });
});

describe("describeStack", () => {
  it.each([
    [undefined, "no stack taken"],
    [
      { beats: 1, failed: "Inspector is not available" },
      "no stack (Inspector is not available)",
    ],
    [
      {
        beats: 1,
        frames: ["spin (index.js:3:9)", "tick (index.js:9:1)"],
        waitedMs: 0.4,
      },
      "stack: spin (index.js:3:9) < tick (index.js:9:1)",
    ],
    [
      { beats: 1, frames: ["listChats (index.js:5:1)"], waitedMs: 664.2 },
      "stack after 664ms out of reach: listChats (index.js:5:1)",
    ],
    [
      { beats: 1, frames: [], waitedMs: 1_840 },
      "no JavaScript on the stack after 1840ms out of reach",
    ],
  ])("describes %j", (stack, expected) => {
    expect(describeStack(stack)).toBe(expected);
  });

  it("names the innermost and outermost frames of a deep stack", () => {
    const frames = Array.from({ length: 30 }, (_, index) => `f${index}`);
    expect(describeStack({ beats: 1, frames, waitedMs: 0 })).toBe(
      "stack: f0 < f1 < f2 < f3 < f4 < f5 < f6 < f7 < … < f27 < f28 < f29",
    );
  });
});
