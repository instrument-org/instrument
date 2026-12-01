import { describe, expect, it, vi } from "vitest";

import { type Held } from "./drag/types";
import {
  favoritesLandingAt,
  favoritesOrder,
  type FavoriteRow,
  folderRowLandingAt,
} from "./favorites-drops";

// The drag session reaches the window's RPC client, which node has no window for.
vi.mock("./drag/session", () => ({ dragAtom: {}, useDropTarget: () => {} }));

// What this app's own drag carries, which is what makes a drop a move.
const own = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("@/client/lib/self-file-drag", () => ({
  isOwnFileDragOf: (paths: readonly string[]) =>
    paths.length > 0 && paths.join("\n") === own.paths.join("\n"),
}));

const HOME = "/Users/mac-user";
const ROWS: FavoriteRow[] = ["Desktop", "Documents", "Downloads"].map(
  (name, index) => ({
    name,
    path: `${HOME}/${name}`,
    rect: { height: 28, left: 8, top: 100 + index * 28, width: 200 },
  }),
);

const place = (name: string): Held => ({
  id: "p",
  kind: "link",
  place: { path: `${HOME}/${name}` },
  title: name,
  url: `file://${HOME}/${name}/`,
});

const files = (...paths: [string, boolean][]): Held => ({
  count: paths.length,
  files: paths.map(([hostPath, isFolder]) => ({ hostPath, isFolder })),
  ids: paths.map(([hostPath]) => hostPath),
  kind: "files",
});

/** What letting go at a height over Favorites does, in a word. */
const at = (held: Held, y: number) => {
  const found = favoritesLandingAt({ held, point: { x: 100, y }, rows: ROWS });
  if (found === undefined || found === "refused") {
    return found ?? "nothing";
  }
  if (found.kind === "favorite") {
    return `${found.moves ? "move" : "add"} at ${String(found.index)}`;
  }
  return found.kind === "into"
    ? `${found.copies ? "copy" : "move"} into ${found.name}`
    : found.kind;
};

describe("favoritesOrder", () => {
  it.each([
    [["Pictures"], 0, "Pictures Desktop Documents Downloads"],
    [["Pictures"], 3, "Desktop Documents Downloads Pictures"],
    [["Downloads"], 1, "Desktop Downloads Documents"],
    [["Desktop"], 3, "Documents Downloads Desktop"],
  ] as const)("puts %o at gap %i: %s", (moving, gap, expected) => {
    expect(
      favoritesOrder(
        ROWS.map((row) => row.name),
        moving,
        gap,
      ).join(" "),
    ).toBe(expected);
  });
});

describe("favoritesLandingAt", () => {
  it.each([
    // A place stands at the line nearest the pointer, adding it there.
    [
      "a place not in Favorites, above the first row",
      place("Pictures"),
      96,
      "add at 0",
    ],
    [
      "a place not in Favorites, on the second row",
      place("Pictures"),
      120,
      "add at 1",
    ],
    [
      "a place not in Favorites, below the last row",
      place("Pictures"),
      190,
      "add at 3",
    ],
    // A Favorites row moves along the same line.
    ["a Favorites row, past the next", place("Desktop"), 160, "move at 2"],
    // Where its row already stands, letting go does nothing.
    ["a Favorites row, at its own line", place("Desktop"), 104, "refused"],
    ["a Favorites row, just below itself", place("Desktop"), 120, "refused"],
    // A folder is added at a line near a row's top or bottom.
    [
      "a folder at a row's top",
      files([`${HOME}/Pictures`, true]),
      130,
      "add at 1",
    ],
    [
      "a folder below the rows",
      files([`${HOME}/Pictures`, true]),
      186,
      "add at 3",
    ],
    // In a row's middle, files and folders go into its folder.
    [
      "a folder in a row's middle",
      files([`${HOME}/Pictures`, true]),
      142,
      "copy into Documents",
    ],
    [
      "a file in a row's middle",
      files([`${HOME}/Desktop/a.png`, false]),
      170,
      "copy into Downloads",
    ],
    // Files that are there already, or the folder itself, go nowhere.
    [
      "a file already in that folder",
      files([`${HOME}/Downloads/a.png`, false]),
      170,
      "refused",
    ],
    [
      "the row's own folder",
      files([`${HOME}/Downloads`, true]),
      170,
      "refused",
    ],
    ["a folder that holds the row's", files([HOME, true]), 170, "refused"],
    // A file off the rows lands nowhere in Favorites.
    [
      "a file below the rows",
      files([`${HOME}/Desktop/a.png`, false]),
      186,
      "refused",
    ],
    // A drag whose files are not known yet changes nothing.
    [
      "files not known yet",
      { count: 1, files: undefined, ids: ["x"], kind: "files" },
      142,
      "refused",
    ],
    // Anything else held is the page's to answer for.
    [
      "a tab",
      { group: "g", id: "t", key: "t", kind: "tab", side: 0 },
      142,
      "nothing",
    ],
  ] satisfies [string, Held, number, string][])(
    "%s: %s",
    (_, held, y, expected) => {
      expect(at(held, y)).toBe(expected);
    },
  );

  it("draws the line between two rows, inset from their sides", () => {
    const found = favoritesLandingAt({
      held: place("Pictures"),
      point: { x: 100, y: 124 },
      rows: ROWS,
    });
    expect(
      found !== "refused" && found?.kind === "favorite" && found.line,
    ).toEqual({
      height: 2,
      left: 14,
      top: 127,
      width: 188,
    });
  });
});

describe("folderRowLandingAt", () => {
  /** What letting go at a point over the rows does, in a word. */
  const over = (held: Held, y: number, x = 100) => {
    const found = folderRowLandingAt({ held, point: { x, y }, rows: ROWS });
    if (found === undefined || found === "refused") {
      return found ?? "nothing";
    }
    return found.kind === "into"
      ? `${found.copies ? "copy" : "move"} into ${found.name}`
      : found.kind;
  };

  it.each([
    [
      "a file from elsewhere on a row",
      files([`${HOME}/Desktop/a.png`, false]),
      142,
      "copy into Documents",
    ],
    // Where a folder would stand between rows of Favorites, here it goes in.
    [
      "a folder near a row's edge",
      files([`${HOME}/Pictures`, true]),
      130,
      "copy into Documents",
    ],
    [
      "a file already in that folder",
      files([`${HOME}/Downloads/a.png`, false]),
      170,
      "refused",
    ],
    [
      "the row's own folder",
      files([`${HOME}/Downloads`, true]),
      170,
      "refused",
    ],
    [
      "files not known yet",
      { count: 1, files: undefined, ids: ["x"], kind: "files" },
      142,
      "refused",
    ],
    // Off the rows it is whatever is under it that answers.
    [
      "a file below the rows",
      files([`${HOME}/Desktop/a.png`, false]),
      186,
      "nothing",
    ],
    ["a place of the sidebar", place("Pictures"), 142, "nothing"],
    [
      "a tab",
      { group: "g", id: "t", key: "t", kind: "tab", side: 0 },
      142,
      "nothing",
    ],
  ] satisfies [string, Held, number, string][])(
    "%s: %s",
    (_, held, y, expected) => {
      expect(over(held, y)).toBe(expected);
    },
  );

  it("takes nothing beside the rows", () => {
    expect(over(files([`${HOME}/Desktop/a.png`, false]), 142, 300)).toBe(
      "nothing",
    );
  });

  it("moves rows held from Files, and copies the same files from elsewhere", () => {
    const held = files([`${HOME}/Desktop/a.png`, false]);
    own.paths = [`${HOME}/Desktop/a.png`];
    expect(over(held, 142)).toBe("move into Documents");
    own.paths = [];
    expect(over(held, 142)).toBe("copy into Documents");
  });

  it("copies rows held from Files with Option", () => {
    own.paths = [`${HOME}/Desktop/a.png`];
    const found = folderRowLandingAt({
      altKey: true,
      held: files([`${HOME}/Desktop/a.png`, false]),
      point: { x: 100, y: 142 },
      rows: ROWS,
    });
    own.paths = [];
    expect(found !== "refused" && found?.kind === "into" && found.copies).toBe(
      true,
    );
  });

  it("rings the row the files are over", () => {
    const found = folderRowLandingAt({
      held: files([`${HOME}/Desktop/a.png`, false]),
      point: { x: 100, y: 142 },
      rows: ROWS,
    });
    expect(found !== "refused" && found?.kind === "into" && found.lit).toEqual(
      ROWS[1]?.rect,
    );
  });
});
