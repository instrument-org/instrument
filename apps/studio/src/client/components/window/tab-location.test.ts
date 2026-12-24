import { ChatIdSchema, StoreId } from "@instrument-org/workspace/client";
import { COMPUTER_ROOT } from "@/shared/computer-href";
import { describe, expect, it } from "vitest";

import {
  chatOfTaskAddress,
  locationCrumbs,
  locationChip,
  locationSeparator,
  type TabLocation,
  tasksOfHref,
} from "./tab-location";

const CHAT = ChatIdSchema.parse("2026-10-01-roofer");
const TASK = StoreId.SessionSchema.parse("ses_01M3AX9RF3C2E9RTATMB602W0B");

const HOME = "/Users/casey";

/** What each part says, and where it goes, as one line per part. */
function readable(location: TabLocation, home = HOME) {
  return locationCrumbs(location, { home }).map((crumb) =>
    crumb.to?.kind === "screen"
      ? `${crumb.label} -> ${crumb.to.href}`
      : crumb.label,
  );
}

describe("locationCrumbs", () => {
  it("walks a folder up from the home folder, written out", () => {
    expect(readable({ kind: "folder", path: "~/Documents/Instrument" }))
      .toMatchInlineSnapshot(`
        [
          "casey -> /files?path=&root=%2FUsers%2Fcasey",
          "Documents -> /files?path=&root=%2FUsers%2Fcasey%2FDocuments",
          "Instrument",
        ]
      `);
  });

  it("walks a Windows folder up from the home folder", () => {
    expect(
      readable(
        { kind: "folder", path: "C:\\Users\\casey\\Downloads" },
        "C:\\Users\\casey",
      ),
    ).toMatchInlineSnapshot(`
      [
        "casey -> /files?path=&root=C%3A%5CUsers%5Ccasey",
        "Downloads",
      ]
    `);
  });

  it("starts a path outside home at the disk's name", () => {
    const volumes = [
      { name: "Macintosh HD", path: "/" },
      { name: "Backup", path: "/Volumes/Backup" },
    ];
    const crumbsOf = (path: string) =>
      locationCrumbs({ kind: "folder", path }, { home: HOME, volumes }).map(
        (crumb) =>
          crumb.to?.kind === "screen"
            ? `${crumb.label} -> ${crumb.to.href}`
            : crumb.label,
      );
    expect({
      bootDisk: crumbsOf("/"),
      onBootDisk: crumbsOf("/Applications/Utilities"),
      onOtherDisk: crumbsOf("/Volumes/Backup/Photos"),
    }).toMatchInlineSnapshot(`
      {
        "bootDisk": [
          "Macintosh HD",
        ],
        "onBootDisk": [
          "Macintosh HD -> /files?path=&root=%2F",
          "Applications -> /files?path=&root=%2FApplications",
          "Utilities",
        ],
        "onOtherDisk": [
          "Backup -> /files?path=&root=%2FVolumes%2FBackup",
          "Photos",
        ],
      }
    `);
  });

  // Below the disk's name the path splits the way the whole path does: at
  // every backslash on Windows, and at a slash alone on a Mac or Linux, where
  // a backslash is a letter in a name.
  it.each([
    [
      "C:\\Windows\\Web\\Wallpaper",
      { name: "Local Disk (C:)", path: "C:\\" },
      [
        "Local Disk (C:) -> /files?path=&root=C%3A%5C",
        "Windows -> /files?path=&root=C%3A%5CWindows",
        "Web -> /files?path=&root=C%3A%5CWindows%5CWeb",
        "Wallpaper",
      ],
    ],
    [
      "/Volumes/Backup/a\\b/c",
      { name: "Backup", path: "/Volumes/Backup" },
      [
        "Backup -> /files?path=&root=%2FVolumes%2FBackup",
        "a\\b -> /files?path=&root=%2FVolumes%2FBackup%2Fa%5Cb",
        "c",
      ],
    ],
  ])("splits %s below its disk's name", (path, volume, crumbs) => {
    expect(
      locationCrumbs(
        { kind: "folder", path },
        { home: HOME, volumes: [volume] },
      ).map((crumb) =>
        crumb.to?.kind === "screen"
          ? `${crumb.label} -> ${crumb.to.href}`
          : crumb.label,
      ),
    ).toEqual(crumbs);
  });

  it("names an app's iCloud container in iCloud Drive by the app's name", () => {
    const containers = "/Users/casey/Library/Mobile Documents";
    const crumbs = (path: string) =>
      locationCrumbs(
        { kind: "folder", path },
        {
          home: HOME,
          iCloudApp: {
            name: "Obsidian",
            path: `${containers}/iCloud~md~obsidian`,
          },
          volumes: [
            { name: "iCloud Drive", path: `${containers}/com~apple~CloudDocs` },
          ],
        },
      ).map((crumb) =>
        crumb.to?.kind === "screen"
          ? `${crumb.label} -> ${crumb.to.href}`
          : crumb.label,
      );
    expect(crumbs(`${containers}/iCloud~md~obsidian`)).toMatchInlineSnapshot(`
      [
        "iCloud Drive -> /files?path=&root=%2FUsers%2Fcasey%2FLibrary%2FMobile+Documents%2Fcom%7Eapple%7ECloudDocs",
        "Obsidian",
      ]
    `);
    expect(
      crumbs(
        "~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Personal",
      ),
    ).toMatchInlineSnapshot(`
      [
        "iCloud Drive -> /files?path=&root=%2FUsers%2Fcasey%2FLibrary%2FMobile+Documents%2Fcom%7Eapple%7ECloudDocs",
        "Obsidian -> /files?path=&root=%2FUsers%2Fcasey%2FLibrary%2FMobile+Documents%2FiCloud%7Emd%7Eobsidian%2FDocuments",
        "Personal",
      ]
    `);
  });

  it("names a container by the known app it is in, among several", () => {
    const containers = "/Users/casey/Library/Mobile Documents";
    expect(
      locationCrumbs(
        {
          kind: "folder",
          path: `${containers}/iCloud~md~obsidian/Documents/Personal`,
        },
        {
          home: HOME,
          iCloudApps: [
            { name: "Pages", path: `${containers}/com~apple~Pages` },
            { name: "Obsidian", path: `${containers}/iCloud~md~obsidian` },
          ],
        },
      ).map((crumb) => crumb.label),
    ).toEqual(["Obsidian", "Personal"]);
  });

  it("starts a path in iCloud Drive at iCloud Drive rather than home", () => {
    const volumes = [
      { name: "Macintosh HD", path: "/" },
      {
        name: "iCloud Drive",
        path: "/Users/casey/Library/Mobile Documents/com~apple~CloudDocs",
      },
    ];
    expect(
      locationCrumbs(
        {
          kind: "folder",
          path: "~/Library/Mobile Documents/com~apple~CloudDocs/Obsidian/Vault",
        },
        { home: HOME, volumes },
      ).map((crumb) =>
        crumb.to?.kind === "screen"
          ? `${crumb.label} -> ${crumb.to.href}`
          : crumb.label,
      ),
    ).toMatchInlineSnapshot(`
      [
        "iCloud Drive -> /files?path=&root=%2FUsers%2Fcasey%2FLibrary%2FMobile+Documents%2Fcom%7Eapple%7ECloudDocs",
        "Obsidian -> /files?path=&root=%2FUsers%2Fcasey%2FLibrary%2FMobile+Documents%2Fcom%7Eapple%7ECloudDocs%2FObsidian",
        "Vault",
      ]
    `);
  });

  it.each([
    ["Mobile Documents/com~apple~CloudDocs/Taxes", ["iCloud Drive", "Taxes"]],
    [
      "CloudStorage/GoogleDrive-casey@example.com/My Drive",
      ["Google Drive", "My Drive"],
    ],
  ])("names another computer's cloud folder in Library/%s", (below, names) => {
    expect(
      locationCrumbs(
        { kind: "folder", path: `/Users/other-mac-user/Library/${below}` },
        { home: HOME, volumes: [{ name: "Macintosh HD", path: "/" }] },
      ).map((crumb) => crumb.label),
    ).toEqual(names);
  });

  it("walks a folder up from the root of the disk", () => {
    expect(readable({ kind: "folder", path: "/Volumes/Backup/Photos" }))
      .toMatchInlineSnapshot(`
      [
        "Volumes -> /files?path=&root=%2FVolumes",
        "Backup -> /files?path=&root=%2FVolumes%2FBackup",
        "Photos",
      ]
    `);
  });

  it("walks a Windows folder outside home up from its volume", () => {
    expect(readable({ kind: "folder", path: "D:\\Photos\\2024" }))
      .toMatchInlineSnapshot(`
        [
          "D: -> /files?path=&root=D%3A%5C",
          "Photos -> /files?path=&root=D%3A%5CPhotos",
          "2024",
        ]
      `);
  });

  it("takes a file to the folders it sits in, from the home folder", () => {
    expect(
      readable({
        kind: "file",
        name: "lisbon.md",
        path: "/Users/casey/Downloads/lisbon.md",
      }),
    ).toMatchInlineSnapshot(`
      [
        "casey -> /files?path=&root=%2FUsers%2Fcasey",
        "Downloads -> /files?path=&root=%2FUsers%2Fcasey%2FDownloads",
        "lisbon.md",
      ]
    `);
  });

  it("takes a file outside the home folder up from the disk", () => {
    expect(
      readable({
        kind: "file",
        name: "lisbon.md",
        path: "/Volumes/Backup/lisbon.md",
      }),
    ).toMatchInlineSnapshot(`
      [
        "Volumes -> /files?path=&root=%2FVolumes",
        "Backup -> /files?path=&root=%2FVolumes%2FBackup",
        "lisbon.md",
      ]
    `);
  });

  it("reads a task as its title and an app page as its name", () => {
    expect(readable({ kind: "task", title: "Book the hotel" }))
      .toMatchInlineSnapshot(`
      [
        "Book the hotel",
      ]
    `);
    expect(readable({ kind: "app", name: "Notion" })).toMatchInlineSnapshot(`
      [
        "Notion",
      ]
    `);
  });

  it("gives a chat one part, going nowhere, and Apps and a built-in page's start none past the chip", () => {
    expect(readable({ kind: "apps" })).toMatchInlineSnapshot(`[]`);
    expect(readable({ kind: "apps", part: "Shopping" })).toMatchInlineSnapshot(`
      [
        "Shopping",
      ]
    `);
    expect(
      readable({ kind: "builtin", screen: "activity" }),
    ).toMatchInlineSnapshot(`[]`);
    expect(readable({ kind: "builtin", part: "Requests", screen: "activity" }))
      .toMatchInlineSnapshot(`
      [
        "Requests",
      ]
    `);
    expect(readable({ kind: "chat", title: "Caffeine mixes" }))
      .toMatchInlineSnapshot(`
      [
        "Caffeine mixes",
      ]
    `);
  });

  it("gives every chat none past the chip", () => {
    expect(readable({ kind: "chats" })).toMatchInlineSnapshot(`[]`);
  });

  it("says an address whole, and a new tab not at all", () => {
    expect(
      readable({ kind: "page", url: "https://example.com/a/b" }),
    ).toMatchInlineSnapshot(`[]`);
    expect(readable({ kind: "newTab" })).toMatchInlineSnapshot(`[]`);
  });

  it("offers nowhere to go from a folder named under its root", () => {
    expect(readable({ kind: "folder", path: "Documents/Instrument" }))
      .toMatchInlineSnapshot(`
      [
        "Documents",
        "Instrument",
      ]
    `);
  });
});

describe("locationSeparator", () => {
  it.each<[string, TabLocation, string, string]>([
    [
      "a Windows folder",
      { kind: "folder", path: "~\\Documents" },
      "C:\\Users\\casey",
      "\\",
    ],
    [
      "a Windows file",
      { kind: "file", name: "a.txt", path: "D:\\Work\\a.txt" },
      "C:\\Users\\casey",
      "\\",
    ],
    ["a Mac folder", { kind: "folder", path: "~/Documents" }, HOME, "/"],
    [
      "an app page",
      { kind: "builtin", part: "General", screen: "settings" },
      "C:\\Users\\casey",
      "/",
    ],
  ])(
    "sets the names of %s apart with its own separator",
    (_, location, home, separator) => {
      expect(locationSeparator(location, home)).toBe(separator);
    },
  );
});

describe("locationChip", () => {
  it.each<[string, TabLocation, string | undefined]>([
    ["an app page", { kind: "app", name: "Gmail" }, "apps"],
    ["Apps", { kind: "apps" }, "apps"],
    [
      "a file",
      { kind: "file", name: "a.md", path: "~/Documents/a.md" },
      "files",
    ],
    ["the home folder", { kind: "folder", path: "~" }, "files"],
    [
      "the top of the computer",
      { kind: "folder", path: COMPUTER_ROOT },
      "files",
    ],
    ["a chat", { kind: "chat", title: "Caffeine mixes" }, "chat"],
    ["every chat", { kind: "chats" }, "chat"],
    ["a new chat, which is a new tab", { kind: "newChat" }, undefined],
    ["a task", { kind: "task", title: "Book the hotel" }, "chat"],
    ["Activity", { kind: "builtin", screen: "activity" }, "activity"],
    ["a page", { kind: "page", url: "https://example.com/" }, undefined],
    ["a new tab", { kind: "newTab" }, undefined],
    ["Extensions", { kind: "builtin", screen: "extensions" }, "extensions"],
    [
      "a part of Settings",
      { kind: "builtin", part: "Providers", screen: "settings" },
      "settings",
    ],
  ])("%s", (_, location, chip) => {
    expect(locationChip(location)).toBe(chip);
  });
});

describe("tasksOfHref", () => {
  it.each([
    ["/tasks", undefined],
    [`/tasks/${TASK}`, { task: TASK }],
    [`/tasks/${TASK}?chat=${CHAT}`, { chat: CHAT, task: TASK }],
    ["/tasks/book", undefined],
    [`/tasks/${TASK}/edit`, undefined],
    ["/memory/book", undefined],
  ])("reads %s", (href, expected) => {
    expect(tasksOfHref(href)).toEqual(expected);
  });
});

describe("chatOfTaskAddress", () => {
  it.each([
    [undefined, undefined],
    ["Not a chat", undefined],
    [CHAT, CHAT],
  ])("reads the list for %s as %s's", (chat, expected) => {
    expect(chatOfTaskAddress(chat)).toBe(expected);
  });
});
