import { type BookmarkRoot } from "@/shared/bookmarks";

import { type PanelSectionId } from "../side-panel-order";
import { type SidebarDrop } from "../sidebar-drop";
import { type Rect } from "./landing";

/** A file or folder held, by where it is on the computer. */
export interface DroppedFile {
  hostPath: string;
  isFolder: boolean;
}

/**
 * What a drag holds, on one of two paths decided by what was grabbed. A
 * piece of the window (a group's tab, a split's side by its gripper, a whole group by its sidebar row, a
 * bookmark or a folder of the bar, a shortcut at the bar's start, a place
 * of Files' sidebar or Files menu) is held by the pointer (`WindowHeld`); content (files
 * from the Finder, Files, a file card or the address field, and a link from a
 * page, a reply, a chip, a row of the Chats list, a chat's title or the address field) is
 * held by the system's drag (`ContentHeld`). A link opens as the tab its
 * address names (`targetOfAddress`) wherever it lands.
 */
export type Held =
  | {
      /** The group it is a tab of, and its side there. */
      group: string;
      id: string;
      /** What its strip knows it by, the tab's id. */
      key: string;
      kind: "tab";
      side: 0 | 1;
    }
  | {
      group: string;
      /** The half of a row of two sides it was pressed by, whose tab up is the one a side's page takes. */
      half?: 0 | 1;
      /** The room its row takes in a list, its height and the space under it. */
      height: number;
      kind: "group";
    }
  | {
      /** All of the tabs on one side of a split, held by the side's gripper: they trade places with the other side, or go to a group of their own or another. */
      group: string;
      kind: "side";
      side: 0 | 1;
    }
  | {
      /** How many of this window's groups are in it, which its head shows while held. */
      count: number;
      /** The room it takes in the list while held, folded, and the space under it. */
      height: number;
      /** Whether it was lifted from the pinned wells, or from the rows under New. */
      isPinned: boolean;
      /**
       * A project's well by its head, held folded, which moves among the
       * pinned wells and the rows under New and lands nowhere else
       * (`DropTarget.takes`).
       */
      kind: "well";
      project: string;
    }
  | {
      /** The group whose side panel it is in. */
      group: string;
      /** The room it takes in the panel, its height and the space under it, in layout px. */
      height: number;
      /** A section of the side panel by its heading, which moves among the sections and lands nowhere else (`DropTarget.takes`). */
      kind: "section";
      section: PanelSectionId;
    }
  | {
      /** A folder of the bookmarks bar, by id, which moves along the bar, and opens as its bookmarks' tabs where a bookmark opens as its tab. */
      folder: string;
      kind: "folder";
      /** The bookmarks in it at the press, in order, each under the tab id it stands under while held and opens under. */
      links: readonly { id: string; title: string; url: string }[];
      title: string;
    }
  | {
      /**
       * Rows of the Bookmarks page held together, by id in the page's
       * order: several picked, or a folder. They move among the page's rows
       * and land nowhere else (`DropTarget.takes`).
       */
      ids: readonly string[];
      kind: "rows";
      /** What the rows are called while held: a folder's name, or how many. */
      title: string;
    }
  | {
      /** How many, which the system's drag says from the start. */
      count: number;
      /** What they are, once main has read them off the system's drag. */
      files: readonly DroppedFile[] | undefined;
      /** The ids their tabs are drawn under while held, and open under. */
      ids: readonly string[];
      kind: "files";
    }
  | {
      /** The bookmark of the bar it is, which moves on the bar and goes from it where nothing takes it. */
      bookmark?: string;
      /** The tab id it stands under while held, in a strip, a room or a side shown, and opens under. */
      id: string;
      kind: "link";
      /**
       * A place of Files' sidebar or of the bar's Files menu, a link to
       * Files at a folder, held by the pointer so the folder itself never
       * leaves the app: its path, and for a row of Favorites, the Favorites rows'
       * paths in order at the press, since let go where nothing takes it
       * it leaves Favorites, and Undo puts it back there.
       */
      place?: { path: string; favorites?: readonly string[] };
      /**
       * Apps, Chats or Files at the bookmarks bar's start, a row of their
       * menus, or a row of the side panel: a link to where it opens, held
       * by the pointer and landing where a bookmark does, though it is no
       * bookmark kept, so the bar's row adds it as one. A place one is
       * still a place, which a composer's box and Favorites take.
       */
      shortcut?: true;
      /** Its name, empty where the system's drag says it only at the release. */
      title: string;
      /** The address it names, empty where the system's drag says it only at the release. */
      url: string;
    };

/**
 * What letting go would do: stand among a side's tabs at a place; join a
 * side as its last tab, or make one end of a lone side a side of its own; go
 * into a sidebar row's group, or be a group of its own in a room between
 * rows; turn a new tab into it, or open in a strip's tab in place of what it
 * shows; trade a split's sides; stand among the bookmarks on the bar; stand among the rows of
 * Files' Favorites, or go into the folder of one; leave Favorites, for one of
 * its places let go where nothing takes it; go with a message, for a place
 * or a chat let go on the box of the composer `box` names; or go to a window of its
 * own: a whole group pulled free of the sidebar, or a link let go past the
 * window's edge.
 */
export type Landing =
  | {
      group: string;
      index: number;
      kind: "strip";
      /** The line in the gap it lands at, in the window's px, where the strip stands still for what came from elsewhere; none where its own tab moves along it. */
      line?: Rect;
      side: 0 | 1;
    }
  | {
      /** The line down the group's outer edge, where the pointer is at it. */
      edge?: Rect;
      group: string;
      /** Joining the group's only side, as a new tab of it. */
      isLone?: true;
      /**
       * Let go on the middle of a page, a link held by the pointer opening
       * as a new tab of that side, in front: nothing is drawn over the page,
       * and only the pointer says so (`data-drop-opens`).
       */
      isMiddle?: true;
      kind: "side";
      lit: Rect;
      /**
       * The side's tab bar, lit in place of its page where what is held
       * opens as the side's last tab, and the line after that tab; no line
       * for a side of one tab, whose page's top row stands in for the bar.
       */
      row?: { line?: Rect; lit: Rect };
      side: 0 | 1;
      /**
       * How wide the side it makes will be, and the lone one beside it,
       * which moves aside for it while it is held there (`useMoveAside`);
       * none in a row too narrow for two, where the edge's line shows it.
       */
      slot?: { beside: number; width: number };
      split: boolean;
    }
  /** The side a side held trades places with, which shows in its place while it is held there (`useLiftedSide`). */
  | { group: string; kind: "swap"; side: 0 | 1 }
  | {
      /** Where among Favorites' rows it stands, from the top. */
      index: number;
      kind: "favorite";
      /** The line between the rows, in the window's px. */
      line: Rect;
      /** Whether it is a row of Favorites already, which moves there. */
      moves: boolean;
    }
  | {
      /** Whether files from elsewhere are copied in, rather than moved as Files' own are. */
      copies: boolean;
      /** The folder, by where it is on the computer. */
      folder: string;
      kind: "into";
      /** Its row, in the window's px. */
      lit: Rect;
      name: string;
    }
  | { kind: "unfavorite"; path: string }
  | {
      box: string;
      /** The chat what is held is, which goes with the message as its chip; none for a place. */
      chat?: string;
      kind: "attach";
      /** The tab whose file, folder or web page goes with the message, the tab staying where it is. */
      tab?: string;
    }
  | { drop: SidebarDrop; kind: "sidebar" }
  /** Ahead of a section of the side panel, or last without one. */
  | { before?: PanelSectionId; kind: "section" }
  | { group: string; kind: "newTab"; lit: Rect; tab: string }
  | {
      group: string;
      kind: "replace";
      /** The tab, in the window's px. */
      lit: Rect;
      side: 0 | 1;
      tab: string;
    }
  | {
      /**
       * The bar's chip under the pointer whose menu a rest there opens: a
       * folder's id, All Bookmarks' root, or the chevron's
       * (`OVERFLOW_CHIP`).
       */
      chip?: string;
      /** The folder it goes into, at `index` among what is in it; loose in `root` without one, the bar without either. */
      folder?: string;
      index: number;
      kind: "bookmarks";
      /** The root it goes into loose, where it goes into no folder: All Bookmarks, or the bar without one. */
      root?: BookmarkRoot;
      /** On the Bookmarks page, the row it is drawn at: a line before or after it, or the row ringed as what it goes into. */
      row?: { at: "after" | "before" | "into"; id: string };
    }
  | { kind: "window" };

/**
 * What the pointer path holds: a piece of the window itself, a tab, a
 * split's side, a whole group by its row, a bookmark of the bar or a shortcut at its start, or a
 * place of Files' sidebar. It
 * moves where it lands, as itself, and leaves the window only as main
 * carries a tab or a group.
 */
export type WindowHeld =
  | Extract<
      Held,
      {
        kind: "folder" | "group" | "rows" | "section" | "side" | "tab" | "well";
      }
    >
  | (Extract<Held, { kind: "link" }> & { bookmark: string })
  | (Extract<Held, { kind: "link" }> & { shortcut: true })
  | (Extract<Held, { kind: "link" }> & {
      place: NonNullable<Extract<Held, { kind: "link" }>["place"]>;
    });

/**
 * What the system's drag holds: files or a link, from another app or from
 * this one's own content (`useContentDrag`), which every target here takes
 * the same way and which can leave the app.
 */
export type ContentHeld = Extract<Held, { kind: "files" | "link" }>;

/** A link that is a bookmark of the bar. */
export function isBookmark(held: Held): boolean {
  return held.kind === "link" && held.bookmark !== undefined;
}

/**
 * What opens as tabs from a strip or a page's outer edge and nowhere else
 * on a page: a bookmark of the bar, a shortcut from its start, or a folder
 * of the bar, as its bookmarks.
 */
export function opensAsBookmark(held: Held): boolean {
  return (
    isBookmark(held) ||
    (held.kind === "link" && held.shortcut === true) ||
    held.kind === "folder"
  );
}

/** The place of Files' sidebar, the Files menu or the side panel a link is, if it is one. */
export function placeOf(held: Held) {
  return held.kind === "link" ? held.place : undefined;
}

/** Whether what is held is a place of Files' own sidebar, which opens as a tab from a strip alone and lands nowhere on a page, its edge included. */
export function isPageOwnPlace(held: Held): boolean {
  return placeOf(held) !== undefined && !opensAsBookmark(held);
}
