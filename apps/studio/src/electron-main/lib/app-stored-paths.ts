import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { registerStoredPaths } from "@instrument-org/workspace/launch";
import path from "node:path";

import { noteBookmarkMoves } from "../bookmarks/bookmark-moves";
import { rewriteRecentFiles } from "../browser-view/history-store";
import { rewriteSavedHistories } from "../browser-view/saved-histories";
import { rewriteFavorites } from "../stores/machine/preferences";
import { rewriteDownloads } from "../stores/workspace/downloads";
import { rewriteFolderAddresses } from "../stores/workspace/kept-state";
import { userDataDirOf } from "./workspaces";

/**
 * The stores Studio keeps paths in, registered with `rewriteStoredPaths` so
 * every move writes them where they went: the tabs a window is left on and
 * their pages' histories, the files the person opened lately and downloaded,
 * Favorites, and the bookmarks. All but Favorites, which are the computer's,
 * live in the machine folder each call names rather than the open
 * workspace's, since a launch settles the paths of a workspace it is not
 * running, and all are rewritten before anything opens them, but for the
 * bookmarks: a synced store, written once it is open (`noteBookmarkMoves`).
 * Called once, first thing in the launch; calling it again changes nothing.
 * What follows a move made while the stores are open is `followMove`.
 */
export function registerAppStoredPaths() {
  const browserDirOf = (machineDir: string) =>
    path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.browser);
  registerStoredPaths("window", ({ machineDir, where }) =>
    rewriteFolderAddresses(
      path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.window),
      where,
    ),
  );
  registerStoredPaths("browser", ({ machineDir, moves }) =>
    rewriteRecentFiles(browserDirOf(machineDir), moves),
  );
  registerStoredPaths("downloads", ({ machineDir, where }) =>
    rewriteDownloads(browserDirOf(machineDir), where),
  );
  registerStoredPaths("tab histories", ({ machineDir, where }) =>
    rewriteSavedHistories(browserDirOf(machineDir), where),
  );
  registerStoredPaths("favorites", ({ machineDir, where }) =>
    rewriteFavorites(userDataDirOf(machineDir), where),
  );
  registerStoredPaths("bookmarks", ({ machineDir, moves }) =>
    noteBookmarkMoves(machineDir, moves),
  );
}
