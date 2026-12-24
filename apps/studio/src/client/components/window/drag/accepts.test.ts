import { describe, expect, it } from "vitest";

import { pageLandingOf, type SideShows, type UnderPoint } from "./accepts";
import { type SideZone } from "./landing";
import { type Held } from "./types";

const LIT = { height: 600, left: 0, top: 0, width: 800 };
const JOIN: SideZone = { kind: "join", lit: LIT, side: 0 };
const EDGE: SideZone = {
  edge: { height: 576, left: 794, top: 12, width: 3 },
  kind: "split",
  lit: LIT,
  side: 1,
};

const FILES: Held = {
  count: 1,
  files: [{ hostPath: "/Users/mac-user/Desktop/Shot.png", isFolder: false }],
  ids: ["f"],
  kind: "files",
};
const LINK: Held = {
  id: "l",
  kind: "link",
  title: "Example",
  url: "https://example.com/",
};
const BOOKMARK: Held = { ...LINK, bookmark: "b" };
const SHORTCUT: Held = {
  id: "s",
  kind: "link",
  shortcut: true,
  title: "Apps",
  url: "instrument://screen/apps",
};
const PLACE: Held = {
  id: "p",
  kind: "link",
  place: { path: "/Users/mac-user/Documents" },
  title: "Documents",
  url: "file:///Users/mac-user/Documents/",
};
const PINNED_PLACE: Held = {
  id: "p",
  kind: "link",
  place: {
    path: "/Users/mac-user/Documents",
    favorites: ["/Users/mac-user/Documents"],
  },
  title: "Documents",
  url: "file:///Users/mac-user/Documents/",
};
const PANEL_PLACE: Held = { ...PLACE, shortcut: true };
const TAB: Held = { group: "g", id: "t", key: "t", kind: "tab", side: 0 };
const FOLDER: Held = {
  folder: "f",
  kind: "folder",
  links: [{ id: "b", title: "Example", url: "https://example.com/" }],
  title: "Reading",
};

/** What letting go over a side's page does, said in a word. */
const landing = ({
  held,
  input = held.kind === "files" ||
  (held.kind === "link" && !held.bookmark && !held.place && !held.shortcut)
    ? "native"
    : "pointer",
  isNearPress,
  shows = "other",
  under,
  zone = JOIN,
}: {
  held: Held;
  input?: "native" | "pointer";
  isNearPress?: boolean;
  shows?: SideShows;
  under?: UnderPoint;
  /** Where the side's page says it goes (`sideZoneAt`), or nowhere (`null`). */
  zone?: SideZone | null;
}) => {
  const found = pageLandingOf({
    group: "g",
    held,
    input,
    isNearPress,
    page: LIT,
    side: 0,
    shows,
    tab: "up",
    under,
    zone: zone ?? undefined,
  });
  if (found === "native" || found === undefined) {
    return found ?? "nothing";
  }
  if (found.kind !== "side") {
    return found.kind;
  }
  return found.split ? "split" : found.isMiddle ? "middle" : "side";
};

describe("pageLandingOf", () => {
  it.each([
    // A web page takes content itself, through the system's drag.
    { expected: "native", held: FILES, shows: "site" },
    { expected: "native", held: LINK, shows: "site" },
    // So does a composer's box: files attach, a link's words go in.
    { expected: "native", held: FILES, under: "box" },
    { expected: "native", held: LINK, under: "box" },
    { expected: "native", held: FILES, shows: "newTab", under: "box" },
    // A field takes a link, not files.
    { expected: "native", held: LINK, under: "text" },
    { expected: "side", held: FILES, under: "text" },
    // A folder in Files takes files.
    { expected: "native", held: FILES, under: "folder" },
    // Files on the ground of a page with a message box go to the box, but on
    // a new tab nobody has written in.
    { expected: "native", held: FILES, under: "message" },
    { expected: "newTab", held: FILES, shows: "newTab", under: "message" },
    // Anything standing over the page hears the drag itself.
    { expected: "native", held: FILES, under: "over" },
    // A new tab turns into content let go on its ground.
    { expected: "newTab", held: FILES, shows: "newTab" },
    { expected: "newTab", held: LINK, shows: "newTab" },
    // Elsewhere content opens on the side.
    { expected: "side", held: FILES },
    { expected: "side", held: LINK },
  ] satisfies {
    expected: string;
    held: Held;
    shows?: SideShows;
    under?: UnderPoint;
  }[])(
    "content: $held.kind over $shows / $under is $expected",
    ({ expected, ...over }) => {
      expect(landing(over)).toBe(expected);
    },
  );

  it.each([FILES, LINK, TAB, BOOKMARK])(
    "the group's outer edge wins over what the page takes ($kind)",
    (held) => {
      expect(landing({ held, shows: "site", under: "box", zone: EDGE })).toBe(
        "split",
      );
    },
  );

  it.each([
    { shows: "other", zone: EDGE },
    { shows: "other", zone: JOIN },
    { shows: "site", zone: JOIN },
    { shows: "newTab", zone: JOIN },
  ] satisfies { shows: SideShows; zone: SideZone }[])(
    "lands a place nowhere on a page, its edge included ($shows, $zone.kind)",
    (over) => {
      expect([
        landing({ held: PLACE, ...over }),
        landing({ held: PINNED_PLACE, ...over }),
      ]).toEqual(["nothing", "nothing"]);
    },
  );

  it("leaves a folder in Files its drops everywhere but the edge", () => {
    expect([
      landing({ held: FILES, under: "folder", zone: JOIN }),
      landing({ held: FILES, under: "folder", zone: EDGE }),
    ]).toEqual(["native", "split"]);
  });

  it.each([
    // A tab lands on no page, only at its edge (`sideZoneAt` says none).
    { expected: "nothing", held: TAB, under: "box", zone: null },
    { expected: "nothing", held: TAB, shows: "newTab", zone: null },
    // A bookmark opens as a new tab from a page's middle, whatever the page
    // has under the pointer, and never in a new tab's place.
    { expected: "middle", held: BOOKMARK },
    { expected: "middle", held: BOOKMARK, zone: null },
    { expected: "middle", held: BOOKMARK, shows: "site" },
    { expected: "middle", held: BOOKMARK, under: "text" },
    { expected: "middle", held: BOOKMARK, under: "box" },
    { expected: "middle", held: BOOKMARK, shows: "newTab" },
    // Near where it was pressed, nothing.
    { expected: "nothing", held: BOOKMARK, isNearPress: true },
    // So does a shortcut at the bar's start, as a bookmark does.
    { expected: "middle", held: SHORTCUT, shows: "site" },
    { expected: "middle", held: SHORTCUT, under: "box" },
    { expected: "middle", held: SHORTCUT, shows: "newTab" },
    { expected: "split", held: SHORTCUT, zone: EDGE },
    // A folder of the bar opens as its bookmarks' tabs from a strip or an
    // edge alone.
    { expected: "nothing", held: FOLDER },
    { expected: "split", held: FOLDER, zone: EDGE },
    // A place of Files' sidebar is a link to Files there, never the folder.
    { expected: "nothing", held: PLACE, under: "folder" },
    // One from the side panel or the bar's Files menu opens as a shortcut
    // does, and is still never handed to a page.
    { expected: "middle", held: PANEL_PLACE, under: "folder" },
    { expected: "middle", held: PANEL_PLACE, shows: "newTab" },
    { expected: "split", held: PANEL_PLACE, zone: EDGE },
  ] satisfies {
    expected: string;
    held: Held;
    isNearPress?: boolean;
    shows?: SideShows;
    under?: UnderPoint;
    zone?: SideZone | null;
  }[])(
    "a piece of the window is never handed to a page: $held.kind over $shows / $under is $expected",
    ({ expected, ...over }) => {
      expect(landing(over)).toBe(expected);
    },
  );
});
