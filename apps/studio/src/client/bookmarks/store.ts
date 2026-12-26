import { keptAtom } from "@/client/lib/kept-state";
import { recordWindowAction } from "@/client/lib/actions";
import { createOpMirror, memoryMirrorBridge } from "@/client/lib/op-mirror";
import { toast } from "@/client/lib/toast";
import {
  applyBookmarkOps,
  type BookmarkOp,
  type BookmarksBridge,
  type BookmarksSnapshot,
  OTHER_ROOT,
} from "@/shared/bookmarks";
import { atom } from "jotai";

import { deletedChatsAtom } from "@/client/atoms/deleted-chats";

import { keptPaths } from "@/shared/bookmark-address";
import { chatOfBookmark } from "@/shared/chat-bookmarks";
import { loggedBookmarkChanges } from "./logged-changes";
import { windowApi } from "@/shared/window-api";

/**
 * The bookmarks as this window shows them: main's (`shared/bookmarks.ts`),
 * with the ops this window has sent and main has not yet applied laid over
 * them (`client/lib/op-mirror.ts`).
 */

/** Main's side, or bookmarks kept in this window's memory where there is no main (tests, a browser). */
const bridge: BookmarksBridge =
  windowApi()?.bookmarks ??
  memoryMirrorBridge<BookmarksSnapshot, BookmarkOp>(
    { acks: {}, bookmarks: [], folders: [] },
    (snapshot, ops) => ({ ...snapshot, ...applyBookmarkOps(snapshot, ops) }),
  );

const mirror = createOpMirror({
  bridge,
  show: (snapshot: BookmarksSnapshot, pending: BookmarkOp[]) =>
    applyBookmarkOps(snapshot, pending),
});

/** Every bookmark and every folder of the bar, in order, as this window shows them: none of a deleted chat's, which main removes once the chat is gone for good. */
export const bookmarksStateAtom = atom((get) => {
  const shown = get(mirror.shownAtom);
  const deleted = get(deletedChatsAtom);
  return deleted.size === 0
    ? shown
    : {
        ...shown,
        bookmarks: shown.bookmarks.filter((bookmark) => {
          const chat = chatOfBookmark(bookmark);
          return chat === undefined || !deleted.has(chat);
        }),
      };
});

/** Every bookmark, on the bar or in a folder, in order, as this window shows them. */
export const bookmarksAtom = atom((get) => get(bookmarksStateAtom).bookmarks);

/** The paths of the files and folders kept as bookmarks (`keptPaths`), for Files to star them. */
export const keptPathsAtom = atom((get) => keptPaths(get(bookmarksAtom)));

/** The ids of the chats kept as bookmarks, by a bookmark of the chat's address (`chatAddressOf`). */
export const bookmarkedChatsAtom = atom((get) => {
  const ids = new Set<string>();
  for (const bookmark of get(bookmarksAtom)) {
    const chat = chatOfBookmark(bookmark);
    if (chat !== undefined) {
      ids.add(chat);
    }
  }
  return ids;
});

/**
 * Whether main has read the bookmarks, so `bookmarksStateAtom` says what is
 * kept: until then an address missing from it may only be unread, and ops
 * made from it could keep an address twice.
 */
export const bookmarksLoadedAtom = atom(
  (get) => get(mirror.confirmedAtom).loading !== true,
);

/** What a change to the bookmarks before main has read them is answered with. */
export const BOOKMARKS_LOADING = "Bookmarks are still loading";

/**
 * Sends ops to main and shows them at once; a batch main refused is taken
 * back off. Refused before main has read the bookmarks
 * (`bookmarksLoadedAtom`), since ops made from what the window shows then
 * were made from none: the toast says so, and the rejection is for a caller
 * that awaits it, so one that drops the promise reports no crash.
 *
 * The bookmarks a batch adds or removes go in the action log as the
 * person's once main has applied it (`loggedBookmarkChanges`). `logged:
 * false` is for a batch that is no change of the person's to keep: one the
 * window makes on its own, or one recorded as something else.
 */
export const applyBookmarkOpsAtom = atom(
  null,
  (
    get,
    set,
    ops: BookmarkOp[],
    { logged = true }: { logged?: boolean } = {},
  ): Promise<void> => {
    if (!get(bookmarksLoadedAtom)) {
      toast.info(BOOKMARKS_LOADING);
      const refused = Promise.reject(
        new Error("The bookmarks are still being read."),
      );
      refused.catch(() => undefined);
      return refused;
    }
    const changes = logged
      ? loggedBookmarkChanges(get(bookmarksStateAtom), ops)
      : [];
    const applied = set(mirror.applyOpsAtom, ops);
    void applied.then(
      () => {
        for (const change of changes) {
          recordWindowAction(change);
        }
      },
      () => undefined,
    );
    return applied;
  },
);

/**
 * Where the address bar's star files a new bookmark, by the place's key
 * (`placeOfKey`): the place last picked for a bookmark, as a browser's star
 * remembers it, the bar as `null`, and All Bookmarks until one is picked. A
 * folder removed since leaves All Bookmarks.
 */
export const lastBookmarkFolderAtom = keptAtom<string | null>(
  "layout",
  "bookmark-folder.v1",
  OTHER_ROOT,
  (value, initial) =>
    value === null || typeof value === "string" ? value : initial,
);
