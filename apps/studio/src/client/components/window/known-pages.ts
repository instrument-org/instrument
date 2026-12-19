import { bookmarksAtom } from "@/client/bookmarks/store";
import { targetOfAddress } from "@/shared/bookmark-address";
import {
  useCompletionPages,
  useRecentPages,
} from "@/client/hooks/use-browser-history";
import { useAtomValue } from "jotai";
import { unique } from "radashi";

import {
  byCompletionRank,
  type CompletablePage,
  type OfferedPage,
} from "@/shared/window/omnibar-match";

/**
 * The pages the command menu and a new tab's box offer to open: the
 * bookmarks, then the pages visited that are not bookmarked, newest first,
 * each once. `visited` is history as it came, with when each was seen.
 * Read only while `enabled`.
 */
export function useKnownPages({ enabled }: { enabled: boolean }) {
  const visited = useRecentPages({ enabled });
  const bookmarks = useAtomValue(bookmarksAtom);
  const lastVisits = new Map(visited.map((page) => [page.url, page.at]));
  const bookmarkPages: OfferedPage[] = unique(
    bookmarks.map((bookmark) => ({
      at: lastVisits.get(bookmark.url),
      favicon: undefined,
      title: bookmark.title,
      url: bookmark.url,
    })),
    (page) => page.url,
  );
  const bookmarked = new Set(bookmarkPages.map((page) => page.url));
  const recentPages: OfferedPage[] = unique(
    visited
      .filter((page) => !bookmarked.has(page.url))
      .map((page) => ({
        at: page.at,
        favicon: page.favicon,
        title: page.title,
        url: page.url,
      })),
    (page) => page.url,
  );
  return { bookmarkPages, recentPages, visited };
}

/**
 * The web pages the address field and a new tab's box know: `completable`
 * is what they finish words to, the bookmarks and the pages the person goes
 * back to (Chromium's significant ones), ranked as Chrome's inline
 * completion is (`byCompletionRank`), and `offered` what they list,
 * bookmarks ahead of every page visited, newest first. The app's own places kept as bookmarks are no web pages. Read only
 * while `enabled`.
 */
export function useFieldPages({ enabled }: { enabled: boolean }): {
  completable: (CompletablePage & OfferedPage)[];
  offered: OfferedPage[];
} {
  const { bookmarkPages, recentPages } = useKnownPages({ enabled });
  const significant = useCompletionPages({ enabled });
  const bookmarked = bookmarkPages.filter(
    (page) => targetOfAddress(page.url)?.kind === "page",
  );
  return {
    completable: unique(
      [
        ...significant,
        // A bookmark not among them counts no visits.
        ...bookmarked.map((page) => ({
          ...page,
          typedCount: 0,
          visitCount: 0,
        })),
      ],
      (page) => page.url,
    )
      .map(({ at, favicon, title, typedCount, url, visitCount }) => ({
        at,
        favicon,
        title,
        typedCount,
        url,
        visitCount,
      }))
      .sort(byCompletionRank),
    offered: [...bookmarked, ...recentPages],
  };
}
