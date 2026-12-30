import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { arrangementOf, windowsCalls } from "./windows-calls";

const KEY = String.raw`Software\InstrumentSettingsTest`;

describe("arrangementOf", () => {
  /** An active path from the desktop's `source` to the screen `target`, as Windows lays one out. */
  const path = (source: number, target: number) => {
    const bytes = Buffer.alloc(72);
    bytes.writeUInt32LE(source, 8);
    bytes.writeUInt32LE(target, 28);
    return bytes;
  };

  it.each([
    ["one", [path(0, 1)]],
    ["mirror", [path(0, 1), path(0, 2)]],
    ["extend", [path(0, 1), path(1, 2)]],
    ["mixed", [path(0, 1), path(0, 2), path(1, 3)]],
  ])("is %s by which screens share a source", (arrangement, paths) => {
    expect(arrangementOf(paths)).toBe(arrangement);
  });
});

// The calls themselves, which only Windows has. Nothing of the person's is
// changed: the one key written is the test's own.
describe.skipIf(process.platform !== "win32")("Windows' own calls", () => {
  afterEach(() => {
    execFileSync("reg", ["delete", `HKCU\\${KEY}`, "/f"]);
  });

  it("write a number to the registry and read it back", () => {
    expect(windowsCalls.registryNumber(KEY, "Test")).toBeUndefined();
    windowsCalls.setRegistryNumber(KEY, "Test", 7);
    expect(windowsCalls.registryNumber(KEY, "Test")).toBe(7);
    expect(
      execFileSync("reg", ["query", `HKCU\\${KEY}`], {
        encoding: "utf8",
      }),
    ).toMatch(/Test\s+REG_DWORD\s+0x7/);
  });
});
