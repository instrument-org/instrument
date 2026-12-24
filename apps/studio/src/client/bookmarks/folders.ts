import { GlyphLead } from "@/client/components/toast-leads";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { createElement } from "react";
import { displayLocale } from "@/client/lib/display-locale";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { toast } from "@/client/lib/toast";
import {
  type Bookmark,
  bookmarksIn,
  type BookmarkFolder,
  itemsOfFolder,
  keyOfPlace,
  orderAfter,
  orderOnBar,
  placeOf,
  placeOfKey,
  siblingsIn,
} from "@/shared/bookmarks";
import { useSetAtom, useStore } from "jotai";

import { restoreOps } from "./outline";
import { applyBookmarkOpsAtom, bookmarksStateAtom } from "./store";

/**
 * Making, renaming and removing bookmark folders, and filing a bookmark in
 * one or taking it back out onto the bar. The bookmarks are
 * read at the press, so nothing redraws for them.
 */
export function useBookmarkFolders() {
  const store = useStore();
  const apply = useSetAtom(applyBookmarkOpsAtom);
  return {
    /**
     * Makes a folder on the bar under `title`, right after the item `after`
     * names, or last; answers it. An empty name makes none.
     */
    create: (title: string, after?: string): BookmarkFolder | undefined => {
      const named = title.trim();
      if (!named) {
        return undefined;
      }
      const state = store.get(bookmarksStateAtom);
      const onBar = siblingsIn(state, undefined);
      const at = onBar.findIndex((each) => each.id === after);
      const before = onBar[at];
      const next = onBar[at + 1];
      const folder: BookmarkFolder = {
        id: crypto.randomUUID(),
        order:
          before === undefined
            ? orderOnBar(state)
            : next === undefined
              ? before.order + 1
              : (before.order + next.order) / 2,
        title: named,
      };
      void apply([{ folder, type: "addFolder" }]);
      return folder;
    },
    /** Files a bookmark last in the place a key names (`placeOfKey`): a folder, All Bookmarks, or the bar without one. */
    moveTo: (bookmark: Bookmark, key: string | undefined) => {
      const state = store.get(bookmarksStateAtom);
      if (keyOfPlace(placeOf(state, bookmark)) === key) {
        return;
      }
      const place = placeOfKey(key);
      const order = orderAfter(siblingsIn(state, place.folder, place.root));
      void apply([{ id: bookmark.id, order, type: "move", ...place }]);
    },
    /**
     * Removes a folder with everything in it, as a browser does, with Undo
     * in a toast that puts the folder and all of it back as it was.
     */
    remove: (folder: BookmarkFolder) => {
      const state = store.get(bookmarksStateAtom);
      const inside = bookmarksIn(itemsOfFolder(state, folder.id));
      const restore = restoreOps(state, { bookmarks: [], folders: [folder] });
      void apply([{ id: folder.id, type: "remove" }]);
      toast(`Deleted “${folder.title}”`, {
        lead: createElement(GlyphLead, { icon: FolderSimpleIcon }),
        action: {
          label: UNDO_LABEL,
          onClick: () => {
            void apply(restore);
          },
        },
        ...(inside.length > 0
          ? {
              description:
                inside.length === 1
                  ? "The bookmark in it was deleted too."
                  : `The ${inside.length.toLocaleString(displayLocale)} bookmarks in it were deleted too.`,
            }
          : {}),
      });
    },
    /** Renames a folder; a name left empty or unchanged keeps the old one. */
    rename: (folder: BookmarkFolder, title: string) => {
      const named = title.trim();
      if (!named || named === folder.title) {
        return;
      }
      void apply([{ id: folder.id, title: named, type: "rename" }]);
    },
  };
}
