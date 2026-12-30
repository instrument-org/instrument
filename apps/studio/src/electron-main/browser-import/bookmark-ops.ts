import {
  barItems,
  type BookmarkOp,
  type Bookmarks,
  orderAfter,
  OTHER_ROOT,
  rootItems,
} from "@/shared/bookmarks";

import { type ImportedBookmarks, type ImportedItem } from "./chromium";

/**
 * The ops that file a profile's bookmarks. While Instrument's bar is empty
 * the profile's bar goes onto it as it was; the rest, and everything once
 * the bar has something on it, goes in one folder in All Bookmarks named
 * for the browser ("From Chrome", or "From Chrome (Work)" with the
 * profile's name where the browser has several), with folders for its
 * Other and Mobile bookmarks, and Safari's own folders and Reading List as
 * they are. Each id is drawn from the browser's own, so
 * importing the same profile again adds only what is new since, wherever
 * the first import put it: an item whose id is taken is left out, and a
 * folder already there takes what is new in it.
 */
export function importBookmarkOps({
  browser,
  existing,
  imported,
  profileDir,
  profileName,
}: {
  browser: { id: string; name: string };
  existing: Bookmarks;
  imported: ImportedBookmarks;
  profileDir: string;
  /** Set where the browser has more than one profile, to name its folder. */
  profileName?: string;
}): BookmarkOp[] {
  const idOf = (sourceId: string) => `import-${browser.id}-${sourceId}`;
  const taken = new Set([
    ...existing.bookmarks.map((bookmark) => bookmark.id),
    ...existing.folders.map((folder) => folder.id),
  ]);
  /** The ops for `items` filed at `place`, none for what is already there. */
  const opsFor = (
    items: readonly ImportedItem[],
    place: { folder: string } | { root?: typeof OTHER_ROOT },
  ): BookmarkOp[] =>
    items.flatMap((item, order): BookmarkOp[] => {
      const id = idOf(item.id);
      if (item.kind === "bookmark") {
        return taken.has(id)
          ? []
          : [
              {
                bookmark: {
                  ...place,
                  id,
                  order,
                  title: item.title,
                  url: item.url,
                },
                type: "add",
              },
            ];
      }
      const inner = opsFor(item.children, { folder: id });
      if (taken.has(id)) {
        return inner;
      }
      // A folder the browser has empty comes over; one whose every item is
      // already here from an earlier import doesn't.
      return inner.length > 0 || item.children.length === 0
        ? [
            {
              folder: { ...place, id, order, title: item.title },
              type: "addFolder",
            },
            ...inner,
          ]
        : [];
    });
  const ontoBar = barItems(existing).length === 0;
  const barOps = ontoBar ? opsFor(imported.bar, {}) : [];
  const top = idOf(profileDir);
  const inTop = opsFor(
    [
      ...(ontoBar ? [] : imported.bar),
      ...(imported.beside ?? []),
      ...folderOf(`${profileDir}-other`, "Other Bookmarks", imported.other),
      ...folderOf(`${profileDir}-mobile`, "Mobile Bookmarks", imported.mobile),
    ],
    { folder: top },
  );
  if (inTop.length === 0 || taken.has(top)) {
    return [...barOps, ...inTop];
  }
  return [
    ...barOps,
    {
      folder: {
        id: top,
        order: orderAfter(
          rootItems(existing, OTHER_ROOT).map((item) =>
            item.kind === "folder" ? item.folder : item.bookmark,
          ),
        ),
        root: OTHER_ROOT,
        title:
          profileName === undefined
            ? `From ${browser.name}`
            : `From ${browser.name} (${profileName})`,
      },
      type: "addFolder",
    },
    ...inTop,
  ];
}

function folderOf(
  id: string,
  title: string,
  children: ImportedItem[],
): ImportedItem[] {
  return children.length > 0 ? [{ children, id, kind: "folder", title }] : [];
}

/** How many bookmarks and folders a tree has, at every depth. */
export function countItems(items: readonly ImportedItem[]): {
  bookmarks: number;
  folders: number;
} {
  return items.reduce(
    (sum, item) => {
      if (item.kind === "bookmark") {
        return { ...sum, bookmarks: sum.bookmarks + 1 };
      }
      const inner = countItems(item.children);
      return {
        bookmarks: sum.bookmarks + inner.bookmarks,
        folders: sum.folders + inner.folders + 1,
      };
    },
    { bookmarks: 0, folders: 0 },
  );
}

/** How many bookmarks a profile has under every root. */
export function bookmarkCount(bookmarks: ImportedBookmarks): number {
  return countItems([
    ...bookmarks.bar,
    ...(bookmarks.beside ?? []),
    ...bookmarks.other,
    ...bookmarks.mobile,
  ]).bookmarks;
}
