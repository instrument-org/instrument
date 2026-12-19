import { type ChosenItem } from "@/shared/drafts";
import { type FileSystemItem } from "@/client/components/extend/file-system-types";
import { type useRecentFiles } from "@/client/hooks/use-recent-files";
import { useEffect, useEffectEvent } from "react";

import { infoItemOf } from "./computer-page-rows";
import { type FileInfoItem } from "./file-info";
import { hostPathOfItem } from "./finder-actions";
import { folderOf, homeRelative } from "@/shared/window/host-path";
import { type combineListings } from "./use-listed-items";

/** The folder the user is looking at, for the conversation. */
export interface FolderOnScreen {
  /** As the person writes it: `~/Documents`. */
  display: string;
  hostPath: string;
  /** How the agent reaches it, when a granted folder covers it. */
  mount?: string;
  /** Names selected in it, a folder's with a trailing slash. */
  selected: string[];
  /** What is selected in it, by host path and kind. */
  selectedItems: ChosenItem[];
  /**
   * As the person walked to it, which is how the location bar names it.
   * Differs from `display` where the folder lives somewhere other than
   * where it is shown: an iCloud Drive app folder.
   */
  walked: string;
}

/** Tells the conversation the folder on screen and what is selected in it, whenever either changes. */
export function useTellFolder({
  currentListing,
  homePath,
  hostPathOf,
  isRecents,
  onFolderChange,
  onScreen,
  refusalOf,
  root,
  rootHostPath,
  selectedItems,
  selectedRecent,
}: {
  currentListing: ReturnType<typeof combineListings>[number]["data"];
  homePath: string;
  hostPathOf: (prefix: string, base?: string) => string;
  isRecents: boolean;
  onFolderChange: ((folder: FolderOnScreen | null) => void) | undefined;
  onScreen: string;
  refusalOf: (prefix: string) => unknown;
  root: string;
  rootHostPath: string | undefined;
  selectedItems: readonly FileSystemItem[];
  selectedRecent:
    | ReturnType<typeof useRecentFiles>["files"][number]
    | undefined;
}) {
  // The folder on screen is one the operating system would not let this app
  // read. On a Mac the first read of a protected folder is the system's own
  // ask, so this is what a declined ask looks like, and where it is undone.
  const isCurrentNotPermitted = refusalOf(onScreen) !== undefined;

  // A folder the system refused has no listing to say where it is, so where
  // it is comes from the root and the prefix instead: the tab row and the
  // conversation still name the folder the person is standing in.
  const refusedHostPath = isCurrentNotPermitted
    ? hostPathOf(onScreen, rootHostPath ?? root)
    : undefined;
  // What the conversation is told "this folder" means. At the recents that is
  // where the selected file lives, since the list itself is nowhere; with
  // nothing selected there, there is no folder to name.
  const recentFolder = selectedRecent
    ? folderOf(selectedRecent.path)
    : undefined;
  const display = isRecents
    ? recentFolder && homeRelative(recentFolder, homePath)
    : (currentListing?.display ??
      (refusedHostPath && homeRelative(refusedHostPath, homePath)));
  // Where the person walked to the folder, which is how the location bar
  // names it: an iCloud Drive app folder under iCloud Drive, though it lives
  // in its app's container.
  const walked =
    isRecents || display === undefined
      ? display
      : homeRelative(hostPathOf(onScreen, rootHostPath ?? root), homePath);
  const hostPath = isRecents
    ? recentFolder
    : (currentListing?.path ?? refusedHostPath);
  const mount = isRecents
    ? selectedRecent?.access && folderOf(selectedRecent.access.shellPath)
    : currentListing?.access?.shellPath;
  // Named from the folder on screen: a file in a folder opened in place in
  // the list is that folder's name and its own. The folder the columns are
  // showing is the folder itself rather than something selected in it.
  const selectedOnScreen = selectedItems.flatMap((item) => {
    const name = isRecents
      ? item.name
      : item.path !== onScreen && item.path.startsWith(onScreen)
        ? item.path.slice(onScreen.length).replace(/\/$/, "")
        : undefined;
    const itemHostPath = hostPathOfItem(item);
    return name && itemHostPath
      ? [
          {
            item: { kind: item.kind, path: itemHostPath } satisfies ChosenItem,
            // A folder's name ends in a slash, so a reader of the name alone
            // can tell it from a file's.
            name: item.kind === "folder" ? `${name}/` : name,
          },
        ]
      : [];
  });
  // One value for the selection, so the effect below runs when it changes
  // rather than on every re-read that rebuilds the same rows.
  const selectedKey = JSON.stringify(selectedOnScreen);
  const tellFolder = useEffectEvent(() => {
    // The recents with nothing selected, or a folder not yet read: no folder
    // is on screen, and the one that was is not still the answer.
    if (display === undefined || hostPath === undefined) {
      onFolderChange?.(null);
      return;
    }
    onFolderChange?.({
      display,
      hostPath,
      ...(mount === undefined ? {} : { mount }),
      selected: selectedOnScreen.map(({ name }) => name),
      selectedItems: selectedOnScreen.map(({ item }) => item),
      walked: walked ?? display,
    });
  });
  // The selection by its key: the rows are rebuilt on every re-read.
  useEffect(() => {
    tellFolder();
  }, [display, hostPath, mount, onFolderChange, selectedKey, walked]);
}

/** Tells the info card what is selected. */
export function useTellInfo({
  onInfoSelection,
  selectedItems,
}: {
  onInfoSelection: ((items: FileInfoItem[]) => void) | undefined;
  selectedItems: readonly FileSystemItem[];
}) {
  // The info card follows the selection, by what it says about each item:
  // the rows are rebuilt on every re-read.
  const infoItems = selectedItems.flatMap(infoItemOf);
  const infoKey = JSON.stringify(infoItems);
  const tellInfo = useEffectEvent(() => {
    onInfoSelection?.(infoItems);
  });
  useEffect(() => {
    tellInfo();
  }, [infoKey, onInfoSelection]);
  useEffect(
    () => () => {
      onInfoSelection?.([]);
    },
    [onInfoSelection],
  );
}
