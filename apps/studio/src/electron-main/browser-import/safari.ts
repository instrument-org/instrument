import {
  readSafariBookmarks,
  type SafariItem,
} from "@instrument-org/workspace/safari-library";

import { type ImportedItem, type ProfileBookmarks } from "./chromium";

/**
 * Safari's bookmarks as the one profile it keeps them in: Favorites as the
 * bar, and beside it the person's own folders, the Bookmarks menu's and the
 * Reading List, each a folder. None where Safari has no bookmarks file.
 * Throws when macOS refuses the folder. Its history is never read here.
 */
export async function readSafariProfiles(
  folder: string,
): Promise<ProfileBookmarks[]> {
  const found = await readSafariBookmarks(folder).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  });
  if (found === undefined) {
    return [];
  }
  const { favorites, others, readingList } = found;
  return [
    {
      bookmarks: {
        bar: favorites.map(imported),
        beside: [
          ...others.map(imported),
          ...(readingList.length > 0
            ? [
                {
                  children: readingList.map(imported),
                  id: "reading-list",
                  kind: "folder" as const,
                  title: "Reading List",
                },
              ]
            : []),
        ],
        mobile: [],
        other: [],
      },
      dir: "Default",
      name: "Safari",
    },
  ];
}

const imported = (item: SafariItem): ImportedItem =>
  item.kind === "folder"
    ? {
        children: item.children.map(imported),
        id: item.id,
        kind: "folder",
        title: item.title,
      }
    : { id: item.id, kind: "bookmark", title: item.title, url: item.url };
