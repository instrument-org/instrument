import { type Bookmarks } from "@/shared/bookmarks";
import { describe, expect, it } from "vitest";

import { loggedBookmarkChanges } from "./logged-changes";

const bookmark = (id: string, folder?: string) => ({
  ...(folder === undefined ? {} : { folder }),
  id,
  order: 0,
  title: `Title of ${id}`,
  url: `https://${id}.example/`,
});

const KEPT: Bookmarks = {
  bookmarks: [bookmark("loose"), bookmark("filed", "inner")],
  folders: [
    { id: "outer", order: 1, title: "Trips" },
    { folder: "outer", id: "inner", order: 0, title: "Lisbon" },
  ],
};

describe("loggedBookmarkChanges", () => {
  it("names one bookmark added by its title, and passes over one whose id is taken", () => {
    expect(
      loggedBookmarkChanges(KEPT, [
        { bookmark: bookmark("new"), type: "add" },
        { bookmark: bookmark("loose"), type: "add" },
      ]),
    ).toEqual([
      { did: "added", kind: "change", name: "Title of new", thing: "bookmark" },
    ]);
  });

  it("counts several, and the bookmarks a removed folder had anywhere in it", () => {
    expect(
      loggedBookmarkChanges(KEPT, [
        { bookmark: bookmark("one"), type: "add" },
        { bookmark: bookmark("two"), type: "add" },
        { id: "outer", type: "remove" },
      ]),
    ).toEqual([
      { did: "added", kind: "change", name: "2 bookmarks", thing: "bookmarks" },
      {
        did: "removed",
        kind: "change",
        name: "Title of filed",
        thing: "bookmark",
      },
    ]);
  });

  it("keeps nothing of a move, a new name or a folder made", () => {
    expect(
      loggedBookmarkChanges(KEPT, [
        { id: "loose", order: 5, type: "move" },
        { id: "loose", title: "Renamed", type: "rename" },
        {
          folder: { id: "made", order: 2, title: "Recipes" },
          type: "addFolder",
        },
      ]),
    ).toEqual([]);
  });
});
