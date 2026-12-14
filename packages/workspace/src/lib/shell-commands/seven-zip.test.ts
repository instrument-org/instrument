import { describe, expect, it } from "vitest";

import { sevenZipSwitches } from "./seven-zip";

describe("sevenZipSwitches", () => {
  it.each([
    [
      ["x", "photos.zip"],
      ["-y", "-p"],
    ],
    [["x", "-psecret", "photos.zip"], ["-y"]],
    [["a", "out.7z", "notes.txt"], ["-y"]],
  ])("puts what %j needs ahead of it", (args, expected) => {
    expect(sevenZipSwitches(args, "darwin")).toEqual(expected);
  });
});
