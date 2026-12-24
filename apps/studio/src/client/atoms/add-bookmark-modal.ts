import { aboutPage } from "@/client/components/toast-leads";
import { studioModalAtom } from "@/client/atoms/studio-modal";
import { sameAddress } from "@/shared/bookmark-address";
import {
  BOOKMARKS_LOADING,
  bookmarksLoadedAtom,
  bookmarksStateAtom,
} from "@/client/bookmarks/store";
import { toast } from "@/client/lib/toast";
import { type Bookmark, OTHER_ROOT } from "@/shared/bookmarks";
import { getDefaultStore } from "jotai";

/**
 * The bookmark editor a link's Add Link to Bookmarks… opened on, from any
 * menu over a link: a page's, a reply's or the window's own. Not kept yet
 * (`isNew`), it is kept by Save. `<AddBookmarkModal />` at the window root
 * reads it.
 */
export const addBookmarkModalAtom = studioModalAtom<{
  bookmark: Bookmark;
  isNew: boolean;
}>();

/**
 * Opens the bookmark editor on a link, named from its words, filed in All
 * Bookmarks as Add to Bookmarks files one; on the bookmark already kept at
 * that address where there is one, as a browser's star opens its editor.
 */
export function openAddBookmark({
  title,
  url,
}: {
  title: string;
  url: string;
}) {
  const store = getDefaultStore();
  if (!store.get(bookmarksLoadedAtom)) {
    toast(BOOKMARKS_LOADING, aboutPage({ title, url }));
    return;
  }
  const kept = store
    .get(bookmarksStateAtom)
    .bookmarks.find((bookmark) => sameAddress(bookmark.url, url));
  store.set(
    addBookmarkModalAtom,
    kept
      ? { bookmark: kept, isNew: false }
      : {
          bookmark: {
            id: crypto.randomUUID(),
            order: 0,
            root: OTHER_ROOT,
            title,
            url,
          },
          isNew: true,
        },
  );
}
