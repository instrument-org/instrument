import { expect, it } from "vitest";

import { driveOf } from "./disk-space";

it.each([
  ["/c/Users/sam", "win32", "C:"],
  ["/e", "win32", "E:"],
  ["//server/share/work", "win32", undefined],
  ["/e/work", "linux", undefined],
])("names the drive %s is on, on %s", (folder, platform, drive) => {
  expect(driveOf({ folder }, platform)).toBe(drive);
});
