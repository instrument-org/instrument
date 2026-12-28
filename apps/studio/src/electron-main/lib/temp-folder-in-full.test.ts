import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { writeTempFolderInFull } from "./temp-folder-in-full";

const SHORT = String.raw`C:\Users\WINDOW~1\AppData\Local\Temp`;
const FULL = String.raw`C:\Users\windows-user\AppData\Local\Temp`;

/** The folders Windows can resolve, by the name each is asked for. */
function resolving(folders: Record<string, string>) {
  vi.spyOn(fs.realpathSync, "native").mockImplementation((asked) => {
    const full = folders[String(asked)];
    if (full === undefined) {
      throw new Error(`ENOENT: ${String(asked)}`);
    }
    return full;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("writeTempFolderInFull", () => {
  it("writes each variable out by itself, leaving one it can't resolve", () => {
    resolving({ [SHORT]: FULL });
    const gone = String.raw`D:\GONEFO~1\Temp`;

    const env = { TEMP: gone, TMP: SHORT };
    writeTempFolderInFull(env);
    expect(env).toEqual({ TEMP: gone, TMP: FULL });

    const onlyTemp = { TEMP: SHORT };
    writeTempFolderInFull(onlyTemp);
    expect(onlyTemp).toEqual({ TEMP: FULL });
  });

  it("leaves a folder with no short name in it, wherever it leads", () => {
    const linked = String.raw`T:\Temp`;
    resolving({ [linked]: String.raw`D:\Scratch\Temp` });
    const env = { TEMP: linked };
    writeTempFolderInFull(env);
    expect(env).toEqual({ TEMP: linked });
  });

  it("leaves a short name on a mapped drive, which resolves to its server", () => {
    const mapped = String.raw`T:\WINDOW~1\Temp`;
    resolving({ [mapped]: String.raw`\\server\share\windows-user\Temp` });
    const env = { TEMP: mapped };
    writeTempFolderInFull(env);
    expect(env).toEqual({ TEMP: mapped });
  });
});
