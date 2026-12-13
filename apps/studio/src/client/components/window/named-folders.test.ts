import { describe, expect, it } from "vitest";

import { folderStandings, respelledFolder } from "./named-folders";
import { type combineListings } from "./use-listed-items";

type HeldListing = ReturnType<typeof combineListings>[number];

/** A folder read whole, naming the folders given. */
function listing(
  names: string[],
  { truncated = false }: { truncated?: boolean } = {},
): HeldListing {
  return {
    data: {
      display: "~/x",
      entries: names.map((name) => ({
        kind: "folder",
        name,
        path: `/Users/sam/x/${name}`,
      })),
      kind: "listing",
      path: "/Users/sam/x",
      total: names.length,
      truncated,
    },
    isError: false,
    isPending: false,
    refusal: undefined,
  };
}

const PENDING: HeldListing = {
  data: undefined,
  isError: false,
  isPending: true,
  refusal: undefined,
};
const GONE: HeldListing = {
  data: undefined,
  isError: true,
  isPending: false,
  refusal: undefined,
};

/** The standings and the folder the tab follows, for listings held by prefix. */
function read(path: string, held: Record<string, HeldListing>) {
  const prefixes = Object.keys(held);
  const listings = Object.values(held);
  const standings = folderStandings(prefixes, listings);
  return {
    respelled: respelledFolder(path, prefixes, listings, standings),
    standings: Object.fromEntries(
      prefixes.map((prefix, index) => [prefix, standings[index]]),
    ),
  };
}

describe("what the folder above says of a held folder", () => {
  it("follows a folder renamed only in letter case, and drops what is under its old spelling", () => {
    expect(
      read("Photos/school photos/", {
        "": listing(["Photos"]),
        "Photos/": listing(["School Photos"]),
        "Photos/school photos/": listing(["2024"]),
        "Photos/school photos/2024/": listing([]),
      }),
    ).toMatchInlineSnapshot(`
      {
        "respelled": {
          "from": "Photos/school photos/",
          "to": "Photos/School Photos/",
        },
        "standings": {
          "": "named",
          "Photos/": "named",
          "Photos/school photos/": "unnamed",
          "Photos/school photos/2024/": "unnamed",
        },
      }
    `);
  });

  it("follows a name the folder above spells in another Unicode form", () => {
    // The address spells é as one character, the disk as e and an accent.
    expect(
      read("Photo \u00e9/", {
        "": listing(["Photo e\u0301"]),
        "Photo \u00e9/": listing([]),
      }).respelled,
    ).toEqual({ from: "Photo \u00e9/", to: "Photo e\u0301/" });
  });

  it("waits for the folder above before showing one under it", () => {
    expect(
      read("a/b/", { "": PENDING, "a/": listing(["b"]), "a/b/": listing([]) })
        .standings,
    ).toMatchInlineSnapshot(`
      {
        "": "named",
        "a/": "unread",
        "a/b/": "unread",
      }
    `);
  });

  it("takes a folder at its word under one listed only in part", () => {
    expect(
      read("a/", { "": listing([], { truncated: true }), "a/": listing([]) })
        .standings,
    ).toMatchInlineSnapshot(`
      {
        "": "named",
        "a/": "named",
      }
    `);
  });

  it("follows nothing where two names above differ only in case", () => {
    expect(
      read("Notes/", {
        "": listing(["notes", "NOTES"]),
        "Notes/": listing([]),
      }),
    ).toMatchInlineSnapshot(`
      {
        "respelled": undefined,
        "standings": {
          "": "named",
          "Notes/": "unnamed",
        },
      }
    `);
  });

  it("follows nothing when the old spelling no longer reads", () => {
    expect(read("Notes/", { "": listing(["notes"]), "Notes/": GONE }))
      .toMatchInlineSnapshot(`
      {
        "respelled": undefined,
        "standings": {
          "": "named",
          "Notes/": "unnamed",
        },
      }
    `);
  });
});
