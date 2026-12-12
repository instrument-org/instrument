import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { homeFolder, testCopy } from "./test-copy";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("testCopy", () => {
  it.each([
    ["", undefined, os.homedir()],
    ["1", { folder: undefined }, os.homedir()],
    // Resolved, so a Windows run gets its drive letter.
    [
      "/tmp/copy",
      { folder: path.resolve("/tmp/copy") },
      `${path.resolve("/tmp/copy")}-home`,
    ],
  ])("reads INSTRUMENT_TEST_COPY=%j", (value, copy, home) => {
    vi.stubEnv("INSTRUMENT_TEST_COPY", value);

    expect(testCopy()).toEqual(copy);
    expect(homeFolder()).toBe(home);
  });

  it("refuses a relative path", () => {
    vi.stubEnv("INSTRUMENT_TEST_COPY", "copy");

    expect(() => testCopy()).toThrowErrorMatchingInlineSnapshot(
      `[Error: INSTRUMENT_TEST_COPY is "copy": it takes an absolute path for the copy's own folder, or 1 to keep this computer's data]`,
    );
  });
});
