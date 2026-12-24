import { removedWords } from "@/client/components/window/bookmark-edits";
import { lineText } from "@/client/lib/toast-list";
import { expect, it } from "vitest";

const bookmark = (title: string) => ({
  id: title,
  order: 0,
  title,
  url: "https://www.example.com/a",
});
const folder = (title: string) => ({ id: title, order: 0, title });

it("names what was removed and counts several by kind", () => {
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
    ].map((removed) => {
      const { about, title } = removedWords(removed);
      return `${title}: ${about.line === undefined ? "" : lineText(about.line)}`;
    }),
  ).toMatchInlineSnapshot(`
    [
      "Removed from Bookmarks: Wikipedia",
      "Removed from Bookmarks: example.com",
      "Removed from Bookmarks: Recipes",
      "Removed 2 bookmarks: Wikipedia and 1 more",
      "Removed a folder and a bookmark: Recipes and 1 more",
      "Removed 2 folders and 2 bookmarks: A and 3 more",
    ]
  `);
});
