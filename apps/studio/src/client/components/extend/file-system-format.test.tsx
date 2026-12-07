import { describe, expect, it } from "vitest";

import { formatFreeSpace } from "./file-system-format";

describe("formatFreeSpace", () => {
  it.each([
    [512, "512 bytes"],
    [4_321_000, "4.3 MB"],
    [38_554_000_000, "38.55 GB"],
    [999_000_000_000, "999 GB"],
    [1_234_567_000_000, "1.23 TB"],
  ])("writes %d bytes as the Finder does", (bytes, text) => {
    expect(formatFreeSpace(bytes)).toBe(text);
  });
});
