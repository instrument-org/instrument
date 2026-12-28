import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import {
  type PathMove,
  registerStoredPaths,
  rewriteStores,
  type StoredPathRewrite,
  userDataDirOf,
} from "@instrument-org/workspace/launch";
import path from "node:path";

import { noteBookmarkMoves } from "../bookmarks/bookmark-moves";
import { rewriteRecentFiles } from "../browser-view/history-store";
import { rewriteSavedHistories } from "../browser-view/saved-histories";
import { rewriteFavorites } from "../stores/machine/preferences";
import { rewriteDownloads } from "../stores/workspace/downloads";
import { rewriteFolderAddresses } from "../stores/workspace/kept-state";

/**
 * The stores Studio keeps paths in: the tabs a window is left on and their
 * pages' histories, the files the person opened lately and downloaded,
 * Favorites, and the bookmarks. All but Favorites, which are the computer's,
 * live in the machine folder each call names rather than the open
 * workspace's, since a launch settles the paths of a workspace it is not
 * running. All are written on disk, since a launch moves most of what it
 * moves before anything opens them. What a window has loaded by then, since
 * windows open while the upgrades run, moves with its files
 * (`rewriteFolderAddresses`), and the bookmarks, a synced store, are written
 * once it is open (`noteBookmarkMoves`). What follows a move made in the
 * running app is `followMove`.
 */
const APP_STORES = new Map<string, StoredPathRewrite>([
  [
    "window",
    ({ machineDir, where }) =>
      rewriteFolderAddresses(
        path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.window),
        where,
      ),
  ],
  [
    "browser",
    ({ machineDir, moves }) =>
      rewriteRecentFiles(browserDirOf(machineDir), moves),
  ],
  [
    "downloads",
    ({ machineDir, where }) =>
      rewriteDownloads(browserDirOf(machineDir), where),
  ],
  [
    "tab histories",
    ({ machineDir, where }) =>
      rewriteSavedHistories(browserDirOf(machineDir), where),
  ],
  [
    "favorites",
    ({ machineDir, where }) =>
      rewriteFavorites(userDataDirOf(machineDir), where),
  ],
  [
    "bookmarks",
    ({ machineDir, moves }) => noteBookmarkMoves(machineDir, moves),
  ],
]);

function browserDirOf(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.browser);
}

/**
 * Registers Studio's stores with `rewriteStoredPaths`, so every move main
 * makes writes them where they went. Called once, first thing in the launch,
 * before anything opens them; calling it again changes nothing.
 */
export function registerAppStoredPaths() {
  for (const [name, rewrite] of APP_STORES) {
    registerStoredPaths(name, rewrite);
  }
}

/**
 * Studio's stores written where `moves` took their paths: the moves a
 * migration in the host made, which the host's own `rewriteStoredPaths`
 * cannot write into stores registered only in main.
 */
export function rewriteAppStoredPaths(moved: {
  machineDir: string;
  moves: readonly PathMove[];
}): string[] {
  return rewriteStores(APP_STORES, moved);
}
