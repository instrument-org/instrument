import { describe, expect, it } from "vitest";

import {
  copiedLinkOf,
  defaultAppLabel,
  defaultBrowserLabel,
  FILE_SURFACES,
  type LinkKind,
  linkKindOf,
  linkMenuRows,
  type LinkSurface,
} from "./link-menu";

/** The rows as one line, a group's first after a bar, so a case reads as the menu it draws. */
const menuOf = (...args: Parameters<typeof linkMenuRows>) =>
  linkMenuRows(...args)
    .map((row) => `${row.startsGroup ? "| " : ""}${row.label}`)
    .join(", ");

/** A page in a tab of the app window: the page's own menu. */
const PAGE: LinkSurface = {
  bookmarks: true,
  downloads: true,
  hasSplits: true,
  hasTabs: true,
  opensHere: true,
  opensOutside: false,
};
/** A page in a popup that stays a window of its own: no tabs, no bookmarks. */
const POPUP: LinkSurface = {
  ...PAGE,
  bookmarks: false,
  hasSplits: false,
  hasTabs: false,
};
/** A reply's link in the window, whose click opens it beside the chat. */
const REPLY: LinkSurface = {
  bookmarks: true,
  downloads: false,
  hasSplits: true,
  hasTabs: true,
  opensHere: false,
  opensOutside: true,
};
/** A document's link, read or edited, whose Open Link opens it in place. */
const DOCUMENT: LinkSurface = { ...REPLY, copiesPath: true, opensHere: true };
/** A link where the window has no tabs: setup, a dialog. */
const NO_WINDOW: LinkSurface = {
  bookmarks: false,
  downloads: false,
  hasSplits: false,
  hasTabs: false,
  opensHere: false,
  opensOutside: true,
};

describe("linkKindOf", () => {
  it.each<[string, LinkKind]>([
    ["https://example.com/a", "web"],
    ["HTTP://example.com", "web"],
    ["file:///Users/mac-user/notes.md", "file"],
    ["/Users/mac-user/notes.md", "file"],
    ["notes.md", "file"],
    ["instrument://chat/abc", "app"],
    ["mailto:sam@example.com", "mail"],
    ["tel:+15551234", "other"],
    ["#plan", "place"],
    ["javascript:void(0)", "place"],
    ["", "place"],
  ])("reads %s as %s", (url, kind) => {
    expect(linkKindOf(url)).toBe(kind);
  });
});

describe("linkMenuRows", () => {
  it.each<[string, LinkKind, LinkSurface, string]>([
    [
      "a website's link on a page",
      "web",
      PAGE,
      "Open Link, Open Link in New Tab, Open Link in New Window, Open Link in Split, Open Link in New Tab Group, | Download Linked File, Download Linked File As…, | Add Link to Bookmarks…, Copy Link",
    ],
    [
      "a website's link in a popup window",
      "web",
      POPUP,
      "Open Link, | Download Linked File, Download Linked File As…, | Copy Link",
    ],
    [
      "a file's link on a local page",
      "file",
      { ...PAGE, downloads: false },
      "Open Link, Open Link in New Tab, Open Link in New Window, Open Link in Split, Open Link in New Tab Group, | Add Link to Bookmarks…, Copy Link",
    ],
    [
      "an app link on a website, which opens nothing of the app's",
      "app",
      {
        ...PAGE,
        bookmarks: false,
        hasSplits: false,
        hasTabs: false,
        opensHere: false,
      },
      "Copy Link",
    ],
    ["a mail link on a page", "mail", PAGE, "Copy Email Address"],
    [
      "a website's link in a reply",
      "web",
      REPLY,
      "Open Link in New Tab, Open Link in New Window, Open Link in Split, Open Link in New Tab Group, | Open Link in Default Browser, | Add Link to Bookmarks…, Copy Link",
    ],
    [
      "an app chip in a reply",
      "app",
      REPLY,
      "Open Link in New Tab, Open Link in New Window, Open Link in Split, Open Link in New Tab Group, | Add Link to Bookmarks…, Copy Link",
    ],
    [
      "a mail chip in a reply",
      "mail",
      REPLY,
      "Open Link, | Copy Email Address",
    ],
    [
      "a file's link in a document",
      "file",
      DOCUMENT,
      "Open Link, Open Link in New Tab, Open Link in New Window, Open Link in Split, Open Link in New Tab Group, | Open Link in Default App, | Add Link to Bookmarks…, Copy Path",
    ],
    [
      "a website's link in a document",
      "web",
      DOCUMENT,
      "Open Link, Open Link in New Tab, Open Link in New Window, Open Link in Split, Open Link in New Tab Group, | Open Link in Default Browser, | Add Link to Bookmarks…, Copy Link",
    ],
    [
      "a website's link where the window has no tabs",
      "web",
      NO_WINDOW,
      "Open Link in Default Browser, | Copy Link",
    ],
    ["a footnote or a # link", "place", DOCUMENT, ""],
    ["a javascript: link on a page", "place", PAGE, ""],
    ["another program's link", "other", REPLY, "Open Link, | Copy Link"],
  ])("offers %s", (_case, kind, surface, rows) => {
    expect(menuOf(kind, surface)).toBe(rows);
  });

  it("says Open over a bookmark or a file's chip", () => {
    expect(
      menuOf(
        "web",
        { ...PAGE, bookmarks: false, downloads: false },
        { noun: "item" },
      ),
    ).toBe(
      "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Copy Link",
    );
    expect(
      menuOf("file", { ...DOCUMENT, opensOutside: false }, { noun: "item" }),
    ).toBe(
      "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Add to Bookmarks, Copy Path",
    );
  });
});

describe("linkMenuRows over a file or folder", () => {
  // On a Mac a file's apps are listed and it can be shared; elsewhere no
  // menu shares.
  const ON_MAC = { opensWith: true, shares: true };
  const WINDOWS_WORDS = {
    info: "Properties",
    showInFileManager: "Show in File Explorer",
    showInFiles: "Show in Files",
    trash: "Move to Recycle Bin",
  };
  const MAC_WORDS = {
    info: "Info",
    showInFileManager: "Show in Finder",
    showInFiles: "Show in Files",
    trash: "Move to Trash",
  };
  // Inside Files itself, showing a thing where it is means the system's file
  // manager, so that is the one row; anywhere else there is a row for each.
  const IN_FILES = new Set(["listing", "place"]);
  const shownBy = (surface: string, words: typeof MAC_WORDS) =>
    IN_FILES.has(surface)
      ? {
          can: { showsInFiles: true },
          words: { ...words, showInFiles: words.showInFileManager },
        }
      : { can: { showsInFileManager: true, showsInFiles: true }, words };

  // Every surface over every system in one snapshot, so a row out of
  // order on one surface reads against the same row on the others.
  it("lists one order on every surface", () => {
    expect(
      Object.fromEntries(
        Object.entries(FILE_SURFACES).flatMap(([surface, can]) => {
          const mac = shownBy(surface, MAC_WORDS);
          const windows = shownBy(surface, WINDOWS_WORDS);
          return [
            [
              `${surface} on a Mac`,
              menuOf(
                "file",
                { ...can, ...ON_MAC, ...mac.can },
                { noun: "item", words: mac.words },
              ),
            ],
            [
              `${surface} elsewhere`,
              menuOf(
                "file",
                { ...can, ...windows.can },
                { noun: "item", words: windows.words },
              ),
            ],
          ];
        }),
      ),
    ).toMatchInlineSnapshot(`
      {
        "link elsewhere": "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Preview, Properties, | Add to Bookmarks, Copy Path, Show in Files, Show in File Explorer",
        "link on a Mac": "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Open With, | Preview, Info, | Add to Bookmarks, Copy Path, Show in Files, Show in Finder, Share…",
        "listing elsewhere": "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Move to Recycle Bin, | Rename, Cut, Copy, Duplicate, Preview, Properties, | Add to Bookmarks, Copy Path, Show in File Explorer",
        "listing on a Mac": "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Open With, | Move to Trash, | Rename, Cut, Copy, Duplicate, Preview, Info, | Add to Bookmarks, Copy Path, Show in Finder, Share…",
        "place elsewhere": "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Copy, Properties, | Add to Bookmarks, Copy Path, Show in File Explorer",
        "place on a Mac": "Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, | Open With, | Copy, Info, | Add to Bookmarks, Copy Path, Show in Finder, Share…",
        "tab elsewhere": "Copy, Properties, | Copy Path, Show in Files, Show in File Explorer",
        "tab on a Mac": "Open With, | Copy, Info, | Copy Path, Show in Files, Show in Finder, Share…",
      }
    `);
  });

  it("saves a copy after showing the file, before sharing it", () => {
    expect(
      menuOf(
        "file",
        {
          ...FILE_SURFACES.tab,
          ...ON_MAC,
          savesAs: true,
          showsInFileManager: true,
        },
        { noun: "item" },
      ),
    ).toMatchInlineSnapshot(
      `"Open With, | Copy, Info, | Copy Path, Show in Files, Show in Finder, Save a Copy…, Share…"`,
    );
  });

  it.each<["add" | "remove", string]>([
    ["add", "Add to Favorites"],
    ["remove", "Remove from Favorites"],
  ])(
    "ends a folder's menu with its place in Favorites (%s)",
    (favorites, row) => {
      expect(
        linkMenuRows("file", { ...FILE_SURFACES.place, favorites }).at(-1)
          ?.label,
      ).toBe(row);
    },
  );

  it.each<[boolean | "remove", string | undefined]>([
    [true, "Add to Bookmarks"],
    ["remove", "Remove from Bookmarks"],
    [false, undefined],
  ])("offers a bookmark row by what is kept (%s)", (bookmarks, row) => {
    expect(
      linkMenuRows(
        "file",
        { ...FILE_SURFACES.listing, bookmarks },
        { noun: "item" },
      ).find((each) => each.id === "bookmark")?.label,
    ).toBe(row);
  });

  it("shares a website's link where the surface shares", () => {
    expect(menuOf("web", { ...REPLY, shares: true })).toMatchInlineSnapshot(
      `"Open Link in New Tab, Open Link in New Window, Open Link in Split, Open Link in New Tab Group, | Open Link in Default Browser, | Add Link to Bookmarks…, Copy Link, Share…"`,
    );
  });
});

describe("defaultBrowserLabel", () => {
  it.each<[string, string | undefined, string]>([
    ["Open Link in Default Browser", "Safari", "Open Link in Safari"],
    ["Open in Default Browser", "Google Chrome", "Open in Google Chrome"],
    ["Open Link in Default Browser", "", "Open Link in Default Browser"],
    ["Open Link in Default Browser", undefined, "Open Link in Default Browser"],
  ])("names %s for %s", (label, name, named) => {
    expect(defaultBrowserLabel(label, name)).toBe(named);
  });
});

describe("defaultAppLabel", () => {
  it.each<[string, null | string, string]>([
    ["Open in Default App", "Numbers", "Open in Numbers"],
    ["Open in Default App", "Finder", "Open in Finder"],
    ["Open in Default App", null, "Open in Default App"],
  ])("names %s for %s", (label, name, named) => {
    expect(defaultAppLabel(label, name)).toBe(named);
  });
});

describe("copiedLinkOf", () => {
  it.each([
    ["mailto:sam@example.com", "sam@example.com"],
    ["mailto:sam%40example.com?subject=Hi", "sam@example.com"],
    ["https://example.com/a?b=1", "https://example.com/a?b=1"],
  ])("copies %s as %s", (url, copied) => {
    expect(copiedLinkOf(url)).toBe(copied);
  });
});
