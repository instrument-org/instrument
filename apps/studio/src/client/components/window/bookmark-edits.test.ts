import { deletedTitle } from "@/client/components/window/bookmark-edits";
import { expect, it } from "vitest";

const bookmark = (title: string) => ({
  id: title,
  order: 0,
  title,
  url: "https://www.example.com/a",
});
const folder = (title: string) => ({ id: title, order: 0, title });

it("names one deleted thing and counts several by kind", () => {
  expect(
    [
      { bookmarks: [bookmark("Wikipedia")], folders: [] },
      { bookmarks: [bookmark("")], folders: [] },
      { bookmarks: [], folders: [folder("Recipes")] },
      { bookmarks: [bookmark("Wikipedia"), bookmark("News")], folders: [] },
      { bookmarks: [bookmark("Wikipedia")], folders: [folder("Recipes")] },
      {
        bookmarks: [bookmark("Wikipedia"), bookmark("News")],
        folders: [folder("A"), folder("B")],
      },
    ].map(deletedTitle),
  ).toMatchInlineSnapshot(`
    [
      "Deleted “Wikipedia”",
      "Deleted “example.com”",
      "Deleted “Recipes”",
      "Deleted 2 bookmarks",
      "Deleted a folder and a bookmark",
      "Deleted 2 folders and 2 bookmarks",
    ]
  `);
});
