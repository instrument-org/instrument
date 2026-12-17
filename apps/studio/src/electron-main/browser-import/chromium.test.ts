import {
  applyBookmarkOps,
  type Bookmarks,
  OTHER_ROOT,
  rootItems,
} from "@/shared/bookmarks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { countItems, importBookmarkOps } from "./bookmark-ops";
import { readChromiumFolder } from "./chromium";

const made: string[] = [];

afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

/** A Chrome data folder laid out as Chrome writes it, with the files given. */
function chromeFolder(files: Record<string, unknown>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chrome-"));
  made.push(root);
  for (const [name, value] of Object.entries(files)) {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      typeof value === "string" ? value : JSON.stringify(value),
    );
  }
  return root;
}

const url = (guid: string, name: string, href: string) => ({
  guid,
  name,
  type: "url",
  url: href,
});
const folder = (guid: string, name: string, children: unknown[]) => ({
  children,
  guid,
  name,
  type: "folder",
});
const roots = (
  bar: unknown[],
  other: unknown[] = [],
  synced: unknown[] = [],
) => ({
  roots: {
    bookmark_bar: folder("bar", "Bookmarks bar", bar),
    other: folder("other", "Other bookmarks", other),
    synced: folder("synced", "Mobile bookmarks", synced),
  },
  version: 1,
});
const STORE_ID = "a".repeat(32);
const BLOCKER_ID = "b".repeat(32);
const LOCALIZED_ID = "c".repeat(32);

describe("readChromiumFolder", () => {
  it("reads every profile's bookmarks and extensions", async () => {
    const root = chromeFolder({
      "Default/Bookmarks": roots(
        [
          url("g1", "Docs", "https://docs.example.com/"),
          folder("g2", "Work", [url("g3", "Board", "https://board.example/")]),
        ],
        [url("g4", "Recipes", "https://food.example/")],
      ),
      "Default/AccountBookmarks": roots([
        url("g5", "Account news", "https://news.example/"),
        url("g1", "Docs again", "https://docs.example.com/"),
      ]),
      [`Default/Extensions/${LOCALIZED_ID}/1.0_0/_locales/en/messages.json`]: {
        appName: { message: "Translator" },
      },
      [`Default/Extensions/${LOCALIZED_ID}/1.0_0/manifest.json`]: {
        default_locale: "en",
        manifest_version: 3,
        name: "__MSG_appName__",
      },
      "Default/Preferences": {
        extensions: {
          settings: {
            [BLOCKER_ID]: {
              from_webstore: true,
              location: 1,
              manifest: {
                manifest_version: 3,
                name: "Ad Blocker",
                permissions: ["declarativeNetRequest"],
              },
            },
            [STORE_ID]: {
              disable_reasons: [1],
              from_webstore: true,
              location: 1,
              manifest: { manifest_version: 3, name: "Notes" },
            },
            ["d".repeat(32)]: { location: 5, manifest: { name: "Hangouts" } },
            ["e".repeat(32)]: {
              from_webstore: true,
              location: 1,
              manifest: { name: "Dark theme", theme: {} },
            },
            not_an_extension_id: { location: 1 },
            ["g".repeat(32)]: { ack_external: true },
          },
        },
      },
      "Default/Secure Preferences": {
        extensions: {
          settings: {
            [LOCALIZED_ID]: {
              from_webstore: true,
              location: 1,
              path: `${LOCALIZED_ID}/1.0_0`,
            },
            ["f".repeat(32)]: {
              location: 4,
              manifest: { manifest_version: 3, name: "My dev build" },
              path: "/Users/mac-user/ext",
            },
          },
        },
      },
      "Local State": {
        profile: {
          info_cache: {
            Default: { name: "Personal", user_name: "sam@example.com" },
            "Profile 1": { name: "Work" },
          },
          profiles_order: ["Profile 1", "Default"],
        },
      },
      "Profile 1/Bookmarks": roots(
        [],
        [],
        [url("m1", "Phone", "https://m.example/")],
      ),
      "System Profile/Bookmarks": roots([url("s1", "Hidden", "https://x/")]),
    });

    const profiles = await readChromiumFolder(root);

    expect(profiles.map((p) => [p.dir, p.name, p.email])).toEqual([
      ["Profile 1", "Work", undefined],
      ["Default", "Personal", "sam@example.com"],
    ]);
    const personal = profiles[1];
    expect(personal?.bookmarks).toMatchInlineSnapshot(`
      {
        "bar": [
          {
            "id": "g1",
            "kind": "bookmark",
            "title": "Docs",
            "url": "https://docs.example.com/",
          },
          {
            "children": [
              {
                "id": "g3",
                "kind": "bookmark",
                "title": "Board",
                "url": "https://board.example/",
              },
            ],
            "id": "g2",
            "kind": "folder",
            "title": "Work",
          },
          {
            "id": "g5",
            "kind": "bookmark",
            "title": "Account news",
            "url": "https://news.example/",
          },
        ],
        "mobile": [],
        "other": [
          {
            "id": "g4",
            "kind": "bookmark",
            "title": "Recipes",
            "url": "https://food.example/",
          },
        ],
      }
    `);
    expect(personal?.extensions).toMatchInlineSnapshot(`
      [
        {
          "disabled": false,
          "id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
          "name": "Ad Blocker",
          "skip": "blocksRequests",
        },
        {
          "disabled": false,
          "id": "ffffffffffffffffffffffffffffffff",
          "name": "My dev build",
          "skip": "unpacked",
        },
        {
          "disabled": true,
          "id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          "name": "Notes",
        },
        {
          "disabled": false,
          "id": "cccccccccccccccccccccccccccccccc",
          "name": "Translator",
        },
      ]
    `);
    expect(profiles[0]?.extensions).toEqual([]);
  });

  it("throws when the folder can't be read", async () => {
    await expect(
      readChromiumFolder(path.join(os.tmpdir(), "no-such-chrome-folder")),
    ).rejects.toThrow(/ENOENT/);
  });

  it("names a profile by its folder when Local State is missing", async () => {
    const root = chromeFolder({
      "Default/Bookmarks": "not json",
      "Profile 3/Preferences": {},
    });
    const profiles = await readChromiumFolder(root);
    expect(
      profiles.map((p) => [p.dir, p.name, countItems(p.bookmarks.bar)]),
    ).toEqual([
      ["Default", "Default", { bookmarks: 0, folders: 0 }],
      ["Profile 3", "Profile 3", { bookmarks: 0, folders: 0 }],
    ]);
  });
});

describe("importBookmarkOps", () => {
  const imported = {
    bar: [
      { id: "g1", kind: "bookmark", title: "Docs", url: "https://docs/" },
      {
        children: [
          { id: "g3", kind: "bookmark", title: "Board", url: "https://b/" },
        ],
        id: "g2",
        kind: "folder",
        title: "Work",
      },
    ],
    mobile: [],
    other: [
      { id: "g4", kind: "bookmark", title: "Recipes", url: "https://f/" },
    ],
  } as const satisfies Parameters<typeof importBookmarkOps>[0]["imported"];
  const browser = { id: "chrome", name: "Chrome" };
  const empty = { bookmarks: [], folders: [] } satisfies Bookmarks;
  const onBar = {
    bookmarks: [
      { id: "kept", order: 0, title: "Kept", url: "https://kept/" },
      {
        id: "mine",
        order: 4,
        root: OTHER_ROOT,
        title: "Mine",
        url: "https://mine/",
      },
    ],
    folders: [],
  } satisfies Bookmarks;
  const describeItems = (items: ReturnType<typeof rootItems>): unknown[] =>
    items.map((item) =>
      item.kind === "folder"
        ? { [item.folder.title]: describeItems(item.items) }
        : item.bookmark.title,
    );
  const importInto = (
    existing: Bookmarks,
    more: Partial<Parameters<typeof importBookmarkOps>[0]> = {},
  ) =>
    applyBookmarkOps(
      existing,
      importBookmarkOps({
        browser,
        existing,
        imported,
        profileDir: "Default",
        ...more,
      }),
    );

  it("puts the bar onto an empty bar and the rest in a folder in All Bookmarks", () => {
    const after = importInto(empty);
    expect({
      all: describeItems(rootItems(after, OTHER_ROOT)),
      bar: describeItems(rootItems(after, undefined)),
    }).toMatchInlineSnapshot(`
      {
        "all": [
          {
            "From Chrome": [
              {
                "Other Bookmarks": [
                  "Recipes",
                ],
              },
            ],
          },
        ],
        "bar": [
          "Docs",
          {
            "Work": [
              "Board",
            ],
          },
        ],
      }
    `);
  });

  it("files everything in one folder in All Bookmarks, after what is there, once the bar has something", () => {
    const after = importInto(onBar);
    expect(describeItems(rootItems(after, OTHER_ROOT))).toMatchInlineSnapshot(`
      [
        "Mine",
        {
          "From Chrome": [
            "Docs",
            {
              "Work": [
                "Board",
              ],
            },
            {
              "Other Bookmarks": [
                "Recipes",
              ],
            },
          ],
        },
      ]
    `);
    expect(describeItems(rootItems(after, undefined))).toEqual(["Kept"]);
  });

  it("names the folder for the profile where the browser has several", () => {
    const after = importInto(onBar, { profileName: "Work" });
    expect(
      rootItems(after, OTHER_ROOT).flatMap((item) =>
        item.kind === "folder" ? [item.folder.title] : [],
      ),
    ).toEqual(["From Chrome (Work)"]);
  });

  it("adds nothing when a profile whose bar went onto the bar is imported again", () => {
    const barOnly = { ...imported, other: [] };
    const once = importInto(empty, { imported: barOnly });
    expect(
      importBookmarkOps({
        browser,
        existing: once,
        imported: barOnly,
        profileDir: "Default",
      }),
    ).toEqual([]);
  });

  it("adds only what is new when the profile is imported again", () => {
    const once = importInto(empty);
    const again = importBookmarkOps({
      browser,
      existing: once,
      imported: {
        ...imported,
        bar: [
          ...imported.bar,
          { id: "g9", kind: "bookmark", title: "New", url: "https://new/" },
        ],
      },
      profileDir: "Default",
    });
    expect(again).toEqual([
      {
        bookmark: {
          folder: "import-chrome-Default",
          id: "import-chrome-g9",
          order: 2,
          title: "New",
          url: "https://new/",
        },
        type: "add",
      },
    ]);
  });

  it("makes no folder for a profile with no bookmarks", () => {
    expect(
      importBookmarkOps({
        browser,
        existing: empty,
        imported: { bar: [], mobile: [], other: [] },
        profileDir: "Default",
      }),
    ).toEqual([]);
  });
});
