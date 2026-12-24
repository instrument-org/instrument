import { aboutPage } from "@/client/components/toast-leads";
import { type Bookmark, OTHER_ROOT_TITLE } from "@/shared/bookmarks";
import { toast } from "@/client/lib/toast";
import { useAtomValue, useSetAtom, useStore } from "jotai";

import { sameAddress } from "@/shared/bookmark-address";
import { allBookmarksAdd } from "@/shared/bookmark-agent-changes";
import { newBookmarkPlace } from "./edit";
import {
  applyBookmarkOpsAtom,
  BOOKMARKS_LOADING,
  bookmarksLoadedAtom,
  bookmarksStateAtom,
  lastBookmarkFolderAtom,
} from "./store";

export { addressOfTab } from "@/shared/bookmark-address";

/**
 * The bookmarks as the address field's star and ⌘D keep and show them: an
 * address is kept once, however it is spelled (`sameAddress`), so keeping
 * it again returns the one already kept.
 */
export function useBookmarkActions() {
  const state = useAtomValue(bookmarksStateAtom);
  const { bookmarks } = state;
  const applyBookmarkOps = useSetAtom(applyBookmarkOpsAtom);
  const lastFolder = useAtomValue(lastBookmarkFolderAtom);
  const bookmarkOf = (url: string) =>
    bookmarks.find((bookmark) => sameAddress(bookmark.url, url));
  return {
    /** Keeps `url` under `title` where a new bookmark goes (`newBookmarkPlace`), and returns the bookmark. */
    bookmark: ({ title, url }: { title: string; url: string }): Bookmark => {
      const kept = bookmarkOf(url);
      if (kept) {
        return kept;
      }
      const bookmark: Bookmark = {
        id: crypto.randomUUID(),
        ...newBookmarkPlace(state, lastFolder),
        title,
        url,
      };
      void applyBookmarkOps([{ bookmark, type: "add" }]);
      return bookmark;
    },
    /** The bookmark kept for an address, if there is one. */
    bookmarkOf,
    /** Every bookmark, in order. */
    bookmarks,
    isBookmarked: (url: string) => bookmarkOf(url) !== undefined,
    remove: (bookmark: Bookmark) => {
      void applyBookmarkOps([{ id: bookmark.id, type: "remove" }]);
    },
    /** Renames a bookmark; a name left empty is kept empty, as Chrome keeps it. */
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
 * Keeps an address the way every add that picks no place does, a row's
 * menu or the agent: loose and first in All Bookmarks, where the side
 * panel lists it at the top. An address kept already stays where it is,
 * and that bookmark is answered.
 */
function addToAllBookmarks(
  store: ReturnType<typeof useStore>,
  { title, url }: { title: string; url: string },
): { bookmark: Bookmark; isNew: boolean } {
  const added = allBookmarksAdd(
    store.get(bookmarksStateAtom),
    { title, url },
    crypto.randomUUID(),
  );
  if (added.isNew) {
    void store.set(applyBookmarkOpsAtom, [
      { bookmark: added.bookmark, type: "add" },
    ]);
  }
  return added;
}

/**
 * Keeping an address from a menu over a link, a file or a tab, for a
 * surface that draws many: the bookmarks are read at the press rather than
 * followed, so a change to them redraws none of the links. An address not
 * kept yet goes into All Bookmarks (`addToAllBookmarks`), and one kept
 * already stays where it is; the toast says which. Until the bookmarks are
 * read nothing is kept, since the address may be kept already.
 */
export function useAddBookmark() {
  const store = useStore();
  // Followed, unlike the bookmarks: it changes once, and read without being
  // followed it can answer with an older snapshot's.
  const isLoaded = useAtomValue(bookmarksLoadedAtom);
  return ({ title, url }: { title: string; url: string }) => {
    if (!isLoaded) {
      toast(BOOKMARKS_LOADING, aboutPage({ title, url }));
      return;
    }
    const { bookmark, isNew } = addToAllBookmarks(store, { title, url });
    if (!isNew) {
      toast("Already in Bookmarks", aboutPage({ title: bookmark.title, url }));
      return;
    }
    toast(`Added to ${OTHER_ROOT_TITLE}`, aboutPage({ title, url }));
  };
}
