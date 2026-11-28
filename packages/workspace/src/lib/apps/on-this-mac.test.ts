import { describe, expect, it } from "vitest";

import { type AppCatalogEntry, getAppCatalog } from "./catalog";
import { catalogEntriesOnThisMac, catalogMacBundleIds } from "./on-this-mac";

/** A directory entry with only what matching reads set. */
function entry(
  slug: string,
  macBundleIds: string[] | undefined,
  {
    rank,
    tier = "listed",
  }: Pick<Partial<AppCatalogEntry>, "rank" | "tier"> = {},
): AppCatalogEntry {
  return {
    authMethods: [],
    category: "tasks",
    description: "",
    domain: `${slug}.example`,
    interfaces: [],
    ...(macBundleIds === undefined ? {} : { macBundleIds }),
    name: slug,
    ...(rank === undefined ? {} : { rank }),
    slug,
    tagline: "",
    tier,
  };
}

const DIRECTORY = [
  entry("chat", ["com.example.chat"], { rank: 20 }),
  entry("notes", ["com.example.notes.legacy", "com.example.notes"], {
    rank: 5,
  }),
  entry("web-only", undefined, { rank: 1 }),
  entry("docs-server", ["com.example.docs"], { tier: "hidden" }),
  entry("music", ["com.example.music"]),
];

describe("catalogEntriesOnThisMac", () => {
  it("answers the services whose app is installed, most used first, by the id found", () => {
    expect(
      catalogEntriesOnThisMac(
        new Set([
          "com.example.chat",
          "com.example.notes",
          "com.example.music",
          "com.example.unlisted",
        ]),
        DIRECTORY,
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "bundleId": "com.example.notes",
          "slug": "notes",
        },
        {
          "bundleId": "com.example.chat",
          "slug": "chat",
        },
        {
          "bundleId": "com.example.music",
          "slug": "music",
        },
      ]
    `);
  });

  it("leaves out a hidden service and answers nothing when no app is installed", () => {
    expect(
      catalogEntriesOnThisMac(new Set(["com.example.docs"]), DIRECTORY),
    ).toEqual([]);
    expect(catalogEntriesOnThisMac(new Set(), DIRECTORY)).toEqual([]);
  });
});

describe("catalogMacBundleIds", () => {
  it("names each id once", () => {
    expect(
      catalogMacBundleIds([
        ...DIRECTORY,
        entry("notes-2", ["com.example.notes"]),
      ]),
    ).toEqual([
      "com.example.chat",
      "com.example.notes.legacy",
      "com.example.notes",
      "com.example.docs",
      "com.example.music",
    ]);
  });
});

describe("the seed's Mac apps", () => {
  // One app standing for two services would offer both whenever it is installed.
  it("gives each bundle id to one service", () => {
    const owners = new Map<string, string[]>();
    for (const { macBundleIds = [], slug } of getAppCatalog()) {
      for (const id of macBundleIds) {
        owners.set(id, [...(owners.get(id) ?? []), slug]);
      }
    }
    expect([...owners].filter(([, slugs]) => slugs.length > 1)).toEqual([]);
  });
});
