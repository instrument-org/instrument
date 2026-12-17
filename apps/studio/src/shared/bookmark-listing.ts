import {
  type BarItem,
  type Bookmark,
  type BookmarkFolder,
  type BookmarkRoot,
  type Bookmarks,
  folderOf,
  OTHER_ROOT,
  parentOf,
  rootItems,
  rootOf,
} from "@/shared/bookmarks";
import { type WindowTabAnswer } from "@instrument-org/workspace/client";

import { folderPath, listedRoot } from "./bookmark-agent-changes";

type ListedBookmark = NonNullable<WindowTabAnswer["bookmarks"]>[number];

/** A bookmark as `instrument bookmarks` tells the agent of it: where it is, its name and its address. */
export function listedBookmark(
  state: Bookmarks,
  bookmark: Bookmark,
): ListedBookmark {
  const folder = folderOf(state, bookmark);
  return {
    id: bookmark.id,
    kind: "bookmark",
    root: listedRoot(rootOf(state, bookmark)),
    title: bookmark.title,
    url: bookmark.url,
    ...(folder ? inFolder(state, folder) : {}),
  };
}

/** Where a folder's member is, as the agent is told: the folder's path. */
function inFolder(state: Bookmarks, folder: BookmarkFolder) {
  return { folder: folderPath(state, folder) };
}

/**
 * Every folder and bookmark as `instrument bookmarks list` reads them, in the
 * Bookmarks page's order: the bar's, then All Bookmarks', each folder
 * before what is filed in it.
 */
export function bookmarkListing(state: Bookmarks): ListedBookmark[] {
  const roots: (BookmarkRoot | undefined)[] = [undefined, OTHER_ROOT];
  const listed = (
    root: BookmarkRoot | undefined,
    items: readonly BarItem[],
  ): ListedBookmark[] =>
    items.flatMap((item): ListedBookmark[] => {
      if (item.kind === "bookmark") {
        return [listedBookmark(state, item.bookmark)];
      }
      const parent = parentOf(state, item.folder);
      return [
        {
          id: item.folder.id,
          kind: "folder",
          root: listedRoot(root),
          title: item.folder.title,
          ...(parent ? inFolder(state, parent) : {}),
        },
        ...listed(root, item.items),
      ];
    });
  return roots.flatMap((root) => listed(root, rootItems(state, root)));
}
