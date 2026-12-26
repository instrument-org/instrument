import { describe, expect, it } from "vitest";

import { folderToChoose } from "./macos-guarded-folders";

describe("folderToChoose", () => {
  it.each([
    [
      "/Users/mac-user/Library/Containers/com.example.recipes",
      "/Users/mac-user/Library/Containers/com.example.recipes/Data",
    ],
    [
      "/Users/mac-user/Library/Containers/com.example.recipes/Data/Documents",
      "/Users/mac-user/Library/Containers/com.example.recipes/Data/Documents",
    ],
    [
      "/Users/mac-user/Library/Group Containers/A1B2C3.recipes",
      "/Users/mac-user/Library/Group Containers/A1B2C3.recipes",
    ],
  ])("opens %s by choosing %s", (hostPath, folder) => {
    expect(folderToChoose(hostPath)).toBe(folder);
  });
});
