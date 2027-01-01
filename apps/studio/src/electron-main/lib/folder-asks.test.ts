import { describe, expect, it } from "vitest";

import { folderAnswers, folderAsks, noteFolderRead } from "./folder-asks";

describe("folderAsks", () => {
  const home = "/Users/mac-user";

  // macOS alone asks about these, and tells them by its own paths.
  it.skipIf(process.platform === "win32")(
    "names the folders macOS asks about under a walk from home",
    () => {
      expect(
        folderAsks({
          home,
          known: new Map([
            ["/Users/mac-user/Documents", "allowed"],
            ["/Users/mac-user/Desktop", "refused"],
          ]),
          notSearched: [],
          platform: "darwin",
          root: home,
        }),
      ).toEqual([
        { name: "Desktop", path: "/Users/mac-user/Desktop", refused: true },
        { name: "Downloads", path: "/Users/mac-user/Downloads" },
        {
          name: "iCloud Drive",
          path: "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs",
        },
      ]);
    },
  );

  it("names none for a walk inside one of them", () => {
    expect(
      folderAsks({
        home,
        known: new Map(),
        notSearched: [],
        platform: "darwin",
        root: "/Users/mac-user/Documents",
      }),
    ).toEqual([]);
  });

  it("offers AppData on Windows as a folder to search in", () => {
    expect(
      folderAsks({
        home: String.raw`C:\Users\windows-user`,
        known: new Map(),
        notSearched: [String.raw`C:\Users\windows-user\AppData`],
        platform: "win32",
        root: String.raw`C:\Users\windows-user`,
      }),
    ).toEqual([
      {
        name: "AppData",
        path: String.raw`C:\Users\windows-user\AppData`,
        searchIn: true,
      },
    ]);
  });
});

describe("noteFolderRead", () => {
  const home = "/Users/mac-user";

  // Kept on a Mac alone, by its own paths.
  it.skipIf(process.platform === "win32").each([
    ["/Users/mac-user/Documents", "/Users/mac-user/Documents"],
    ["/Users/mac-user/Documents/Taxes", "/Users/mac-user/Documents"],
    ["/Users/mac-user/Documents Old", undefined],
    ["/Users/mac-user", undefined],
  ])("for %s, keeps %s as allowed", (folder, guarded) => {
    expect(noteFolderRead({ folder, home, platform: "darwin" })).toBe(guarded);
  });

  // As above, on a Mac alone.
  it.skipIf(process.platform === "win32")(
    "lets a search from home into a folder read from inside",
    () => {
      noteFolderRead({
        folder: "/Users/mac-user/Downloads/Invoices",
        home,
        platform: "darwin",
      });
      expect(folderAnswers([]).get("/Users/mac-user/Downloads")).toBe(
        "allowed",
      );
    },
  );

  it("keeps nothing off a Mac", () => {
    expect(
      noteFolderRead({
        folder: String.raw`C:\Users\windows-user\Documents`,
        home: String.raw`C:\Users\windows-user`,
        platform: "win32",
      }),
    ).toBeUndefined();
  });
});
