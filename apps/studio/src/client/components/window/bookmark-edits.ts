import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { applyBookmarkOpsAtom } from "@/client/bookmarks/store";
import { type Bookmark, type BookmarkFolder } from "@/shared/bookmarks";
import { toast } from "@/client/lib/toast";
import { useSetAtom } from "jotai";
import { withoutWww } from "@instrument-org/shared";

/** What a bookmark is called where it is shown: its own title, or its site's. */
export function bookmarkName(bookmark: Bookmark): string {
  return bookmark.title || hostOf(bookmark.url);
}

/**
 * Renaming a bookmark and removing one, wherever bookmarks are shown: a
 * name left empty is kept empty, as Chrome keeps it, and a removal says so
 * with a way to undo it.
 */
export function useBookmarkEdits() {
  const applyBookmarkOps = useSetAtom(applyBookmarkOpsAtom);
  return {
    remove: (bookmark: Bookmark) => {
      void applyBookmarkOps([{ id: bookmark.id, type: "remove" }]);
      toast(deletedTitle({ bookmarks: [bookmark], folders: [] }), {
        action: {
          label: UNDO_LABEL,
          // Back where it was, by the order it had.
          onClick: () => {
            void applyBookmarkOps([{ bookmark, type: "add" }]);
          },
        },
      });
    },
    rename: (bookmark: Bookmark, title: string) => {
      const named = title.trim();
      if (named === bookmark.title) {
        return;
      }
      void applyBookmarkOps([
        { id: bookmark.id, title: named, type: "rename" },
      ]);
    },
  };
}

/**
 * What the toast after removing bookmarks says: the one removed by name, or
 * the folders and bookmarks counted by kind, `Removed a folder and 2 bookmarks`.
 */
export function deletedTitle(removed: {
  bookmarks: readonly Bookmark[];
  folders: readonly BookmarkFolder[];
}): string {
  const [onlyFolder] = removed.folders;
  const [onlyBookmark] = removed.bookmarks;
  if (removed.folders.length + removed.bookmarks.length === 1) {
    return `Removed “${onlyFolder?.title ?? (onlyBookmark ? bookmarkName(onlyBookmark) : "")}” from Bookmarks`;
  }
  const counted = (count: number, kind: string) =>
    count === 0
      ? []
      : [count === 1 ? `a ${kind}` : `${count.toString()} ${kind}s`];
  return `Removed ${[
    ...counted(removed.folders.length, "folder"),
    ...counted(removed.bookmarks.length, "bookmark"),
  ].join(" and ")}`;
}

/** The site a page is on, as its bar would name it. */
export function hostOf(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  return withoutWww(new URL(url).hostname) || url;
}
