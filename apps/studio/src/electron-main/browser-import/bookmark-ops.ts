import {
  type BookmarkOp,
  type Bookmarks,
  orderAfter,
  OTHER_ROOT,
  rootItems,
} from "@/shared/bookmarks";

import { type ImportedBookmarks, type ImportedItem } from "./chromium";

/**
 * The ops that file a profile's bookmarks into All Bookmarks, in one folder
 * named for the browser ("From Chrome"): the bar's items first, then folders
 * for its Other and Mobile bookmarks where it has any. Each id is drawn from
 * the browser's own, so importing the same profile again adds only what is
 * new since: an add whose id is taken is ignored.
 */
export function importBookmarkOps({
  browser,
  existing,
  imported,
  profileDir,
}: {
  browser: { id: string; name: string };
  existing: Bookmarks;
  imported: ImportedBookmarks;
  profileDir: string;
}): BookmarkOp[] {
  const idOf = (sourceId: string) => `import-${browser.id}-${sourceId}`;
  const top = idOf(profileDir);
  const ops: BookmarkOp[] = [];
  const addAll = (items: readonly ImportedItem[], folder: string) => {
    items.forEach((item, order) => {
      const id = idOf(item.id);
      if (item.kind === "bookmark") {
        ops.push({
          bookmark: { folder, id, order, title: item.title, url: item.url },
          type: "add",
        });
      } else {
        ops.push({
          folder: { folder, id, order, title: item.title },
          type: "addFolder",
        });
        addAll(item.children, id);
      }
    });
  };
  const inRoot = [
    ...imported.bar,
    ...folderOf(`${profileDir}-other`, "Other Bookmarks", imported.other),
    ...folderOf(`${profileDir}-mobile`, "Mobile Bookmarks", imported.mobile),
  ];
  if (inRoot.length === 0) {
    return [];
  }
  ops.push({
    folder: {
      id: top,
      order: orderAfter(
        rootItems(existing, OTHER_ROOT).map((item) =>
          item.kind === "folder" ? item.folder : item.bookmark,
        ),
      ),
      root: OTHER_ROOT,
      title: `From ${browser.name}`,
    },
    type: "addFolder",
  });
  addAll(inRoot, top);
  return ops;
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
