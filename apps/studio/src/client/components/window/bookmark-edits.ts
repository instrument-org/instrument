import {
  aboutPage,
  GlyphLead,
  moreWords,
} from "@/client/components/toast-leads";
import type { ToastOptions } from "@/client/lib/toast-list";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { createElement } from "react";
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
      const { about, title } = removedWords({
        bookmarks: [bookmark],
        folders: [],
      });
      toast(title, {
        ...about,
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
 * What the toast after removing bookmarks says: that they went, or how many
 * of each kind where there were several (`Removed a folder and 2 bookmarks`),
 * and what the first is.
 */
export function removedWords(removed: {
  bookmarks: readonly Bookmark[];
  folders: readonly BookmarkFolder[];
}): { about: Pick<ToastOptions, "lead" | "line">; title: string } {
  const [folder] = removed.folders;
  const [bookmark] = removed.bookmarks;
  const count = removed.folders.length + removed.bookmarks.length;
  const name = folder?.title ?? (bookmark ? bookmarkName(bookmark) : "");
  const about = {
    lead:
      folder === undefined && bookmark
        ? aboutPage(bookmark).lead
        : createElement(GlyphLead, { icon: FolderSimpleIcon }),
    line: count > 1 ? { after: moreWords(count - 1), text: name } : name,
  };
  if (count === 1) {
    return { about, title: "Removed from Bookmarks" };
  }
  const counted = (each: number, kind: string) =>
    each === 0
      ? []
      : [each === 1 ? `a ${kind}` : `${each.toString()} ${kind}s`];
  return {
    about,
    title: `Removed ${[
      ...counted(removed.folders.length, "folder"),
      ...counted(removed.bookmarks.length, "bookmark"),
    ].join(" and ")}`,
  };
}

/** The site a page is on, as its bar would name it. */
export function hostOf(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  return withoutWww(new URL(url).hostname) || url;
}
