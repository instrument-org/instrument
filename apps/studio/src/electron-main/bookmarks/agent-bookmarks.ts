import {
  applyBookmarkOpsFromMain,
  readBookmarks,
} from "@/electron-main/bookmarks/serve-bookmarks";
import {
  agentChangeOps,
  allBookmarksAdd,
  bookmarkChangesBetween,
} from "@/shared/bookmark-agent-changes";
import { bookmarkListing, listedBookmark } from "@/shared/bookmark-listing";
import {
  type AgentBookmarks,
  BOOKMARKS_NOT_READ,
  BOOKMARKS_READ_WAIT_MS,
} from "@instrument-org/workspace/electron";

/**
 * The bookmarks main keeps, as an agent lists and changes them
 * (`instrument bookmarks`): an add as a menu's Add to Bookmarks makes it
 * (`allBookmarksAdd`), any other change as the Bookmarks page does
 * (`agentChangeOps`), each answered once it is on disk with what became of
 * each bookmark. A change is finished even where the host that asked ends.
 */
export const agentBookmarks: AgentBookmarks = {
  change: async (ask) => {
    const before = await bookmarksOnceRead();
    if (before === undefined) {
      return { refused: BOOKMARKS_NOT_READ };
    }
    const added =
      ask.type === "add"
        ? allBookmarksAdd(before, ask, crypto.randomUUID())
        : undefined;
    const made =
      ask.type === "add"
        ? {
            ops: added?.isNew
              ? [{ bookmark: added.bookmark, type: "add" as const }]
              : [],
          }
        : agentChangeOps(before, ask);
    if ("error" in made) {
      return { refused: made.error };
    }
    if (made.ops.length > 0) {
      await applyBookmarkOpsFromMain(made.ops);
    }
    const after = (await bookmarksOnceRead()) ?? before;
    return {
      changes: bookmarkChangesBetween(before, after),
      ...(added === undefined
        ? {}
        : {
            bookmark: {
              ...listedBookmark(after, added.bookmark),
              isNew: added.isNew,
            },
          }),
    };
  },
  list: async () => {
    const bookmarks = await bookmarksOnceRead();
    return bookmarks === undefined
      ? { refused: BOOKMARKS_NOT_READ }
      : { bookmarks: bookmarkListing(bookmarks) };
  },
};

/**
 * The bookmarks, once main has read them, or undefined when that takes
 * longer than an ask waits (`BOOKMARKS_READ_WAIT_MS`).
 */
async function bookmarksOnceRead() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = await Promise.race([
    readBookmarks().then(({ bookmarks }) => bookmarks),
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        resolve(undefined);
      }, BOOKMARKS_READ_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  return read;
}
