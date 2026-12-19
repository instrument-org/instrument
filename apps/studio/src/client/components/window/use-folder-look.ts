import {
  type ComputerFolderView,
  computerFolderViewsAtom,
} from "@/client/atoms/window";
import {
  type FileSystemGroupKey,
  type FileSystemSortState,
  type FileSystemView,
} from "@/client/components/extend/file-system-types";
import { useAtom } from "jotai";
import { useState } from "react";

import { folderViewKey } from "./computer-folder-paths";
import { joinHostPath } from "@/shared/window/host-path";

/**
 * How many folders' layouts are kept. Past it the one left alone longest goes
 * back to opening the way a folder never set does.
 */
const FOLDER_VIEWS_KEPT = 500;

/** The order a folder never sorted by hand opens in. */
const NAME_SORT: FileSystemSortState = { direction: "asc", key: "name" };

/** The order the recents open in: the most recently opened first. */
const RECENTS_SORT: FileSystemSortState = {
  direction: "desc",
  key: "openedAt",
};

/**
 * The order Downloads opens in, as the Finder's does: the newest first. A
 * download's creation is when it arrived, which stands in for the Finder's
 * Date Added.
 */
const DOWNLOADS_SORT: FileSystemSortState = {
  direction: "desc",
  key: "createdAt",
};

/** The layout, order and grouping of the folder on screen, kept per folder. */
export function useFolderLook({
  current,
  homePath,
  isRecents,
  root,
  settled,
  view,
}: {
  current: string;
  homePath: string;
  isRecents: boolean;
  root: string;
  settled: boolean;
  view: FileSystemView;
}) {
  const [folderViews, setFolderViews] = useAtom(computerFolderViewsAtom);
  // The layout and order go the way a Finder window's do. The layout belongs
  // to the tab: walking from folder to folder (a double-click, the columns,
  // back and forward) keeps it, and each step of the tab's history holds the
  // layout it was shown in. Arriving at a folder directly (a place, a new
  // tab, a typed path) is the one time a folder's own layout counts
  // (`arrivalViewOf`). The order belongs to the folder however it is reached,
  // and one never set is by name, except Downloads, newest first; the recents
  // are a list of their own and open newest first.
  const folderKeyOf = (prefix: string) => folderViewKey(root, prefix, homePath);
  // The folder whose look is shown and kept. The columns draw every column in
  // one order and grouping, as the Finder's do, so theirs is the first
  // column's folder, which stays put while a folder deeper in them is
  // selected; leaving the columns shows the last column's folder in its own.
  const lookKey = folderKeyOf(current);
  const downloadsKey = homePath ? joinHostPath(homePath, "Downloads") : null;
  const sortOf = (key: string) =>
    folderViews[key]?.sort ??
    (isRecents
      ? RECENTS_SORT
      : key === downloadsKey
        ? DOWNLOADS_SORT
        : NAME_SORT);
  const groupOf = (key: string) => folderViews[key]?.group ?? null;
  const [shown, setShown] = useState(() => ({
    at: lookKey,
    group: groupOf(lookKey),
    sort: sortOf(lookKey),
  }));
  // Set during render rather than in an effect, so the folder is drawn in its
  // own order from its first frame. A new root arrives a render ahead of the
  // folder under it, so nothing is taken until the two agree.
  if (settled && shown.at !== lookKey) {
    setShown({
      at: lookKey,
      group: groupOf(lookKey),
      sort: sortOf(lookKey),
    });
  }
  const keepLook = (look: ComputerFolderView) => {
    setShown((previous) => ({
      ...previous,
      group: look.group ?? null,
      sort: look.sort,
    }));
    // Newest last, so the oldest are the ones let go of past the cap.
    setFolderViews((previous) => {
      const kept: [string, ComputerFolderView][] = [
        ...Object.entries(previous).filter(([at]) => at !== lookKey),
        [lookKey, look],
      ];
      return Object.fromEntries(kept.slice(-FOLDER_VIEWS_KEPT));
    });
  };
  const sortBy = (sort: FileSystemSortState) => {
    keepLook({ group: shown.group, sort, view });
  };
  const groupBy = (group: FileSystemGroupKey | null) => {
    keepLook({ group, sort: shown.sort, view });
  };
  return { groupBy, keepLook, shown, sortBy };
}
