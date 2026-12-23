import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import {
  type PathMove,
  registerStoredPaths,
  rewriteStores,
  type StoredPathRewrite,
} from "@instrument-org/workspace/launch";
import path from "node:path";

import { rewriteRecentFiles } from "../browser-view/history-store";
import { rewriteFolderAddresses } from "../stores/workspace/kept-state";

/**
 * The stores Studio keeps paths in: the Files tabs a window is left on, and
 * the files the person opened lately. Both live in the machine folder each
 * call names rather than the open workspace's, since a launch settles the
 * paths of a workspace it is not running.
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
      rewriteRecentFiles(
        path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.browser),
        moves,
      ),
  ],
]);

/**
 * Registers Studio's stores with `rewriteStoredPaths`, so every move main
 * makes writes them where they went, before anything opens them. Called
 * once, first thing in the launch; calling it again changes nothing.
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
