import { fileHref, folderHref } from "@/shared/computer-href";
import { describe, expect, it } from "vitest";

import {
  addressOfTab,
  copyableOfAddress,
  fileAddressOf,
  keptPaths,
  opensWhenDropped,
  sameAddress,
  targetOfAddress,
} from "./bookmark-address";

const HOME = "/Users/mac-user";

describe("addressOfTab", () => {
  it.each([
    [
      "/chats/01JZ8Q0V3W6Y8A2B4C6D8E0F2G",
      "instrument://chat/01JZ8Q0V3W6Y8A2B4C6D8E0F2G",
    ],
    [
      folderHref("/Users/mac-user/Downloads"),
      "file:///Users/mac-user/Downloads/",
    ],
    ["/files?path=Documents%2F&root=~", "file:///Users/mac-user/Documents/"],
    [
      fileHref("/Users/mac-user/Notes/plan #2.md"),
      "file:///Users/mac-user/Notes/plan%20%232.md",
    ],
    ["/activity", "instrument://screen/activity"],
    ["/chat-list?q=roof", "instrument://screen/chats"],
    ["/settings/providers", "instrument://settings/providers"],
    ["/settings", "instrument://settings/general"],
    ["/apps/", "instrument://screen/apps"],
    ["/apps/slack", "instrument://app/slack"],
    ["/new-tab", undefined],
    ["/chats/?draft=d1", undefined],
    ["/files?path=&root=recents%3A", undefined],
  ])("%s is %s", (href, address) => {
    expect(addressOfTab({ href, kind: "screen" }, HOME)).toBe(address);
  });
});

it("reads a page's address off its tab, and none for a blank one", () => {
  expect(addressOfTab({ kind: "page", url: "https://example.com/a" })).toBe(
    "https://example.com/a",
  );
  expect(addressOfTab({ kind: "page", url: "about:blank" })).toBeUndefined();
});

describe("opensWhenDropped", () => {
  it.each([
    ["https://example.com/a", true],
    ["file:///Users/mac-user/Notes/plan.md", true],
    ["instrument://app/tella", true],
    ["instrument://chat/01JZ8Q0V3W6Y8A2B4C6D8E0F2G", true],
    ["instrument://file/Users/mac-user/Notes/plan.md", true],
    ["instrument://files?path=~/Notes/", true],
    ["instrument://site-icon/tella.com?theme=light", false],
    ["instrument://computer-file-abc123/Users/mac-user/a.png", false],
    ["crx://extension-icon/abcdef/32/1", false],
    ["data:image/png;base64,AAAA", false],
    ["blob:instrument://app/1234", false],
    ["javascript:alert(1)", false],
    ["mailto:sam@example.com", false],
    ["not an address", false],
  ])("%s → %s", (address, expected) => {
    expect(opensWhenDropped(address)).toBe(expected);
  });
});

it.fails("reads a Windows file the same from the app's address as from its file: address", () => {
  expect(
    sameAddress(
      "instrument://file/C:/Users/windows-user/a.md",
      "file:///C:/Users/windows-user/a.md",
    ),
  ).toBe(true);
});

describe("targetOfAddress", () => {
  it.each([
    ["https://example.com/", { kind: "page", url: "https://example.com/" }],
    ["instrument://chat/abc", { href: "/chats/abc", kind: "screen" }],
    [
      "instrument://screen/activity",
      { href: "/screen/activity", kind: "screen" },
    ],
    [
      "instrument://file/Users/mac-user/Downloads/",
      { isFolder: true, kind: "path", path: "/Users/mac-user/Downloads" },
    ],
    [
      "file:///Users/mac-user/Downloads/",
      { isFolder: true, kind: "path", path: "/Users/mac-user/Downloads" },
    ],
    [
      "instrument://file/Users/mac-user/Notes/plan %232.md",
      {
        isFolder: false,
        kind: "path",
        path: "/Users/mac-user/Notes/plan #2.md",
      },
    ],
    [
      "file:///Users/mac-user/Site/index.html#intro",
      { kind: "page", url: "file:///Users/mac-user/Site/index.html#intro" },
    ],
    [
      fileAddressOf("/Users/mac-user/Notes/plan #2.md"),
      {
        isFolder: false,
        kind: "path",
        path: "/Users/mac-user/Notes/plan #2.md",
      },
    ],
    [
      fileAddressOf("C:\\", { isFolder: true }),
      { isFolder: true, kind: "path", path: "C:\\" },
    ],
    [
      fileAddressOf("\\\\server\\share\\Specs", { isFolder: true }),
      { isFolder: true, kind: "path", path: "\\\\server\\share\\Specs" },
    ],
    [
      fileAddressOf("\\\\server\\share\\doc.html"),
      { isFolder: false, kind: "path", path: "\\\\server\\share\\doc.html" },
    ],
    // The link the agent's tools write for one file or folder.
    [
      "instrument://files?path=%2FUsers%2Fmac-user%2FSpecs%2F&group=Specs",
      { isFolder: true, kind: "path", path: "/Users/mac-user/Specs" },
    ],
    [
      "instrument://files?path=%2FUsers%2Fmac-user%2Fa.md",
      { isFolder: false, kind: "path", path: "/Users/mac-user/a.md" },
    ],
    // An address of the app's own it doesn't know opens a tab that says so.
    [
      "instrument://files?path=%2Fa.md&path=%2Fb.md",
      {
        href: "/missing?address=instrument%3A%2F%2Ffiles%3Fpath%3D%252Fa.md%26path%3D%252Fb.md",
        kind: "screen",
      },
    ],
    [
      "instrument://nowhere/x?y=1",
      {
        href: "/missing?address=instrument%3A%2F%2Fnowhere%2Fx%3Fy%3D1",
        kind: "screen",
      },
    ],
    [
      "instrument://debug/components",
      {
        href: "/missing?address=instrument%3A%2F%2Fdebug%2Fcomponents",
        kind: "screen",
      },
    ],
  ])("%s", (address, target) => {
    expect(targetOfAddress(address)).toEqual(target);
  });
});

it("takes two spellings of the app's address as one", () => {
  expect(
    sameAddress(
      "instrument://file/Users/mac-user/My Notes/",
      "instrument://FILE/Users/mac-user/My%20Notes",
    ),
  ).toBe(true);
  expect(sameAddress("https://example.com", "https://example.com/")).toBe(true);
  expect(sameAddress("instrument://chat/a", "instrument://chat/b")).toBe(false);
});

it("takes a file kept by an earlier build's address as the same file", () => {
  expect(
    sameAddress(
      "instrument://file/Users/mac-user/My Notes/plan %232.md",
      fileAddressOf("/Users/mac-user/My Notes/plan #2.md"),
    ),
  ).toBe(true);
  expect(
    sameAddress(
      "instrument://file/Users/mac-user/Downloads/",
      "file:///Users/mac-user/Downloads/",
    ),
  ).toBe(true);
  expect(
    sameAddress("file:///Users/mac-user/a.md", "file:///Users/mac-user/b.md"),
  ).toBe(false);
});

it("keeps the paths of the files and folders bookmarked, as Files names them", () => {
  expect(
    keptPaths([
      { url: fileAddressOf("/Users/mac-user/My Notes/plan #2.md") },
      { url: fileAddressOf("/Users/mac-user/Downloads", { isFolder: true }) },
      { url: "instrument://file/Users/mac-user/Old%20Notes/" },
      { url: "https://example.com/" },
      { url: "instrument://chat/01JZ8Q0V3W6Y8A2B4C6D8E0F2G" },
    ]),
  ).toEqual(
    new Set([
      "/Users/mac-user/My Notes/plan #2.md",
      "/Users/mac-user/Downloads",
      "/Users/mac-user/Old Notes",
    ]),
  );
});

it("copies a kept file or folder as its path, and anything else as its address", () => {
  expect(
    [
      fileAddressOf(`${HOME}/Notes/plan.md`),
      fileAddressOf(`${HOME}/Skills/writing`, { isFolder: true }),
      "https://example.com/",
    ].map(copyableOfAddress),
  ).toMatchInlineSnapshot(`
    [
      {
        "label": "Copy Path",
        "value": "/Users/mac-user/Notes/plan.md",
      },
      {
        "label": "Copy Path",
        "value": "/Users/mac-user/Skills/writing",
      },
      {
        "label": "Copy Link",
        "value": "https://example.com/",
      },
    ]
  `);
});
