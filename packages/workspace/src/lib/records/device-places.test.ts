import { describe, expect, it } from "vitest";

import { addressOnThisComputer } from "./device-places";

const places = {
  here: { home: "/Users/mac-user", workspace: "/Users/mac-user/Instrument" },
  others: [
    {
      home: "/Users/other-mac-user",
      workspace: "/Volumes/Work/Instrument",
    },
    { home: "C:\\Users\\windows-user", workspace: "D:\\Instrument" },
  ],
};

describe("addressOnThisComputer", () => {
  it.each([
    [
      "a file in another computer's workspace, by its file:// address",
      "file:///Volumes/Work/Instrument/Files/Plan%20B.html",
      "file:///Users/mac-user/Instrument/Files/Plan%20B.html",
    ],
    [
      "a path in another computer's home",
      "/Users/other-mac-user/wireframes/a.html",
      "/Users/mac-user/wireframes/a.html",
    ],
    [
      "a Windows path in its workspace",
      "D:\\Instrument\\Files\\notes.md",
      "/Users/mac-user/Instrument/Files/notes.md",
    ],
    [
      "a Windows file:// address in its home",
      "file:///C:/Users/windows-user/Desktop/a.txt",
      "file:///Users/mac-user/Desktop/a.txt",
    ],
    [
      "a Windows file:// address with its drive's colon encoded",
      "file:///C%3A/Users/windows-user/Desktop/a.txt",
      "file:///Users/mac-user/Desktop/a.txt",
    ],
    [
      "a path no other computer keeps",
      "/Volumes/Nobody/file.md",
      "/Volumes/Nobody/file.md",
    ],
    [
      "a path that only starts with another home's name",
      "/Users/other-mac-user-2/file.md",
      "/Users/other-mac-user-2/file.md",
    ],
    ["a web address", "https://example.com/a", "https://example.com/a"],
  ])("answers %s", (_label, given, expected) => {
    expect(addressOnThisComputer(given, places)).toBe(expected);
  });

  it("spells a path the Windows way on a computer running Windows", () => {
    expect(
      addressOnThisComputer("/Users/other-mac-user/Desktop/a.txt", {
        here: { home: "C:\\Users\\windows-user" },
        others: [{ home: "/Users/other-mac-user" }],
      }),
    ).toBe("C:\\Users\\windows-user\\Desktop\\a.txt");
  });

  // Two Windows computers syncing the workspace through Dropbox, each in a
  // folder of its own, a path written in another case than the folder.
  it("reads a Windows path in any case", () => {
    expect(
      addressOnThisComputer(
        "file:///c:/users/windows-user/Dropbox/Instrument/Files/a.html",
        {
          here: {
            home: "C:\\Users\\other-windows-user",
            workspace: "D:\\Dropbox\\Instrument",
          },
          others: [
            {
              home: "C:\\Users\\windows-user",
              workspace: "C:\\Users\\windows-user\\Dropbox\\Instrument",
            },
          ],
        },
      ),
    ).toBe("file:///D:/Dropbox/Instrument/Files/a.html");
  });
});
