import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";

import { windowsCalls } from "./windows-calls";

const KEY = String.raw`Software\InstrumentSettingsTest`;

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
