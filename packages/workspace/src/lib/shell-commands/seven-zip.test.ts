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
    [["x", "-y", "photos.zip"], ["-p"]],
  ])("puts what %j needs ahead of it", (args, expected) => {
    expect(sevenZipSwitches(args, "darwin")).toEqual(expected);
  });

  it.each([
    [
      ["l", "photos.zip"],
      ["-y", "-p", "-sccUTF-8"],
    ],
    [
      ["l", "-sccWIN", "photos.zip"],
      ["-y", "-p"],
    ],
  ])("on Windows puts what %j needs ahead of it", (args, expected) => {
    expect(sevenZipSwitches(args, "win32")).toEqual(expected);
  });
});
