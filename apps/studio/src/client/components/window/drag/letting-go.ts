import { opensOf } from "./held-tabs";
import {
  isBookmark,
  isPageOwnPlace,
  type Held,
  type Landing,
  opensAsBookmark,
  placeOf,
} from "./types";

/**
 * What letting go of what is held does where it would land, and the line
 * said under it while it is held there: one answer for every pair of what
 * can be held and where it can land, which the lander acts on and the drag
 * layer says. Each line says what opens or moves, and where, in the words a
 * person would use: a group by its name, left and right for halves.
 *
 * - `move`: a tab, a split's side or a whole group goes there, as itself.
 * - `open`: a link or files open there as the tabs their addresses name.
 * - `keep`: kept on the bookmarks bar.
 * - `favorite`: a folder or a place stands among Favorites' rows there.
 * - `into`: files go into the folder of a row of Favorites.
 * - `unfavorite`: a place of Favorites let go where nothing takes it, in the window
 *   or past it, leaves Favorites, as Finder's sidebar lets go of one.
 * - `attach`: a place goes with the message in a composer's box, as its
 *   folder dragged from Files' listing does; a chat goes as its chip, and
 *   a file, folder or web page dragged by its tab's address field as its
 *   file, folder or link, the tab staying where it is.
 *
 * Let go where nothing takes it, past the window's edge included, a bookmark
 * or a folder of the bar stays where it is kept.
 *
 * A bookmark, a shortcut at the bar's start or in the side panel, or a
 * place held is a piece of the window, as a tab is, which no page's content
 * takes: a bookmark or a shortcut opens as a tab from a strip, a lone page's
 * outer edge, or a page's middle as a new tab in front, with no line, and a
 * place of Files' own sidebar from a strip alone.
 *
 * No line where what is held already stands where it would go: its own
 * strip, a whole group's room in the list.
 */
export type Outcome =
  | {
      does:
        | "attach"
        | "into"
        | "keep"
        | "move"
        | "open"
        | "favorite"
        | "unfavorite";
      line: string | undefined;
    }
  | { does: "nothing"; line: undefined };

export function outcomeOf(
  held: Held,
  landing: Landing | undefined,
  {
    groupTitle = () => undefined,
    isPointerElsewhere = false,
    tabCount = 1,
  }: {
    /** A group's name, which the line names it by. */
    groupTitle?: (group: string) => string | undefined;
    /** Whether another window holds it, so the pointer here cannot say a page's middle opens it. */
    isPointerElsewhere?: boolean;
    /** How many tabs a whole group or a split's side held brings, said where it goes to a strip. */
    tabCount?: number;
  } = {},
): Outcome {
  const isOwnTab =
    held.kind === "tab" || held.kind === "side" || held.kind === "group";
  // A bookmark, a shortcut or a place held by the pointer, a link that is a
  // piece of the window, which a page's content never takes.
  const isPiece = opensAsBookmark(held) || placeOf(held) !== undefined;
  const goes = (line: string | undefined): Outcome => ({
    does: isOwnTab ? "move" : "open",
    line,
  });
  const nothing: Outcome = { does: "nothing", line: undefined };
  if (!landing) {
    return nothing;
  }
  // A folder opens as the tabs of the bookmarks in it that have an address,
  // so one with none opens nothing.
  const opens = held.kind === "folder" ? opensOf(held).length : 1;
  if (opens === 0 && landing.kind !== "bookmarks") {
    return nothing;
  }
  switch (landing.kind) {
    case "bookmarks": {
      return {
        does: "keep",
        line:
          isBookmark(held) || held.kind === "folder" || held.kind === "rows"
            ? "Move here"
            : "Add to bookmarks",
      };
    }
    case "strip": {
      // Its own tab stands in the strip itself; anything from elsewhere
      // goes to the line.
      if (landing.line === undefined) {
        return goes(undefined);
      }
      if (held.kind === "group" || held.kind === "side") {
        return goes(
          `Move ${String(tabCount)} ${tabCount === 1 ? "tab" : "tabs"} here`,
        );
      }
      return goes(
        held.kind === "tab"
          ? "Move here"
          : opens > 1
            ? `Open ${String(opens)} tabs here`
            : "Open in a new tab",
      );
    }
    case "replace":
    case "newTab": {
      // Only content opens in a tab's place; a tab never replaces another,
      // a new tab's page takes no bookmark or place, as no page does, and
      // the tabs of a folder never take one tab's place.
      return isOwnTab || opens > 1 || (landing.kind === "newTab" && isPiece)
        ? nothing
        : goes("Open in this tab");
    }
    case "side": {
      // A place of Files' own sidebar opens as a tab from a strip alone,
      // and a bookmark or a shortcut from a strip, a lone page's outer edge,
      // or a page's middle, which only the pointer says.
      if (landing.isMiddle) {
        return opensAsBookmark(held) && held.kind === "link"
          ? goes(isPointerElsewhere ? "Open in a new tab" : undefined)
          : nothing;
      }
      if (isPageOwnPlace(held) || (opensAsBookmark(held) && !landing.split)) {
        return nothing;
      }
      if (landing.isLone && isOwnTab) {
        // Only content opens as a new tab of a page it is let go on.
        return nothing;
      }
      if (!landing.split) {
        // The side's own tab bar, lit, says which side.
        return goes(
          held.kind === "tab"
            ? "Move here"
            : opens > 1
              ? `Open ${String(opens)} tabs here`
              : "Open in a new tab",
        );
      }
      const where = landing.side === 0 ? "the left" : "the right";
      return goes(
        held.kind === "tab" || held.kind === "side"
          ? `Move to ${where}`
          : `Open on ${where}`,
      );
    }
    case "swap": {
      return held.kind === "side" ? goes("Swap sides") : nothing;
    }
    case "section": {
      // The place opened for it says it.
      return { does: "nothing", line: undefined };
    }
    case "sidebar": {
      if (held.kind === "group") {
        // A whole group takes a room in the list, standing there itself.
        return landing.drop.kind === "into" ? nothing : goes(undefined);
      }
      if (landing.drop.kind !== "into") {
        return goes("New tab group");
      }
      const title = groupTitle(landing.drop.group);
      return goes(
        isOwnTab
          ? title
            ? `Move to ${title}`
            : "Move to this group"
          : title
            ? `Add to ${title}`
            : "Add to this group",
      );
    }
    case "favorite": {
      return {
        does: "favorite",
        line: landing.moves ? "Move here" : "Add to Favorites",
      };
    }
    case "into": {
      return {
        does: "into",
        line: `${landing.copies ? "Copy" : "Move"} into ${landing.name}`,
      };
    }
    case "unfavorite": {
      return placeOf(held)?.favorites
        ? { does: "unfavorite", line: "Remove from Favorites" }
        : nothing;
    }
    case "attach": {
      // The box says it in its own outline.
      return placeOf(held) ||
        landing.chat !== undefined ||
        landing.tab !== undefined
        ? { does: "attach", line: undefined }
        : nothing;
    }
  }
}
