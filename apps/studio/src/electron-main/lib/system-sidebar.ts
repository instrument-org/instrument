import { computerPlaces } from "@instrument-org/workspace/files";
import { instrumentFolderUnchosen } from "@instrument-org/workspace/launch";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

import { adoptSystemSidebar } from "@/shared/favorite-places";

import { getMachinePreferences } from "../stores/machine/preferences";
import { logger } from "@/electron-main/lib/electron-logger";
import { powerShellArgs, runHelper } from "./file-open-target/helper-process";
import { finderFavorites } from "./mac-native";
import { windowsPowerShell } from "./windows-system-program";
import { hostClient } from "./workspace-host-client";
import { getWorkspaceRun } from "./workspace-run";

/**
 * The places the Files sidebar lists by default: as the running workspace
 * lists them once it has started, and before that (a first launch, before
 * setup places the workspace) in the home folder, by their names.
 */
async function defaultPlaces() {
  return getWorkspaceRun().kind === "started"
    ? hostClient().workspace.computer.places()
    : computerPlaces({ outputDir: instrumentFolderUnchosen() });
}

/**
 * The folders the system's own file manager pins to its sidebar, in its
 * order: the Finder's Favorites on a Mac, Quick Access's pins on Windows, the
 * GTK bookmarks the Linux file managers share. Nothing where the system has
 * none to read.
 */
async function systemSidebarFolders(): Promise<string[] | undefined> {
  if (process.platform === "darwin") {
    return finderFavorites();
  }
  if (process.platform === "linux") {
    const bookmarks = await fs
      .readFile(
        path.join(os.homedir(), ".config", "gtk-3.0", "bookmarks"),
        "utf8",
      )
      .catch(() => undefined);
    return bookmarks === undefined ? undefined : gtkBookmarkFolders(bookmarks);
  }
  if (process.platform === "win32") {
    const stdout = await runHelper({
      args: powerShellArgs(QUICK_ACCESS_SCRIPT),
      file: windowsPowerShell(),
    });
    return quickAccessFolders(stdout);
  }
  return undefined;
}

/**
 * File Explorer's Quick Access, in its order, as JSON: the folders pinned
 * there, its defaults included. A folder there only because it is used often
 * carries no pin and is left out, and so is anything not on a disk (a
 * library, a phone).
 */
const QUICK_ACCESS_SCRIPT = String.raw`$quickAccess = (New-Object -ComObject Shell.Application).Namespace('shell:::{679f85cb-0220-4080-b29b-5540cc05aab6}')
ConvertTo-Json -Compress @(foreach ($item in $quickAccess.Items()) {
  if ($item.IsFolder -and $item.IsFileSystem -and $item.ExtendedProperty('System.Home.IsPinned') -eq $true) { $item.Path }
})`;

/** The folder paths the Quick Access script wrote. */
export function quickAccessFolders(stdout: string): string[] {
  const trimmed = stdout.trim();
  if (!trimmed) {
    return [];
  }
  const parsed: unknown = JSON.parse(trimmed);
  // ConvertTo-Json writes a lone path as a string rather than a list of one.
  return z
    .string()
    .array()
    .parse(Array.isArray(parsed) ? parsed : [parsed]);
}

/**
 * The local folders in a GTK bookmarks file: one `file://` address a line,
 * then an optional label. Other addresses (a server, a trash) are left out.
 */
export function gtkBookmarkFolders(bookmarks: string): string[] {
  return bookmarks.split("\n").flatMap((line) => {
    const address = line.trim().split(" ")[0];
    if (!address?.startsWith("file://")) {
      return [];
    }
    try {
      return [fileURLToPath(address)];
    } catch {
      return [];
    }
  });
}

/**
 * Gives the Files sidebar the pins the system's file manager shows, once per
 * computer, so it opens looking like the sidebar the person already knows.
 * A computer the pins could not be read on tries again at the next launch.
 */
export async function adoptSystemSidebarOnce(): Promise<void> {
  const preferences = getMachinePreferences();
  if (preferences.get("systemSidebarAdopted")) {
    return;
  }
  try {
    const system = await systemSidebarFolders();
    if (system === undefined) {
      return;
    }
    const { favorites } = await defaultPlaces();
    // A GTK bookmarks file lists only the folders the person added, so a
    // default it leaves out was not removed there, and none is removed.
    const defaults =
      process.platform === "linux"
        ? []
        : favorites
            .filter((place) => place.kind !== "output")
            .map((place) => place.path);
    const existing = await Promise.all(
      system.map(async (folder) =>
        (await fs.stat(folder).catch(() => undefined))?.isDirectory()
          ? folder
          : undefined,
      ),
    );
    preferences.set(
      "favoriteChanges",
      adoptSystemSidebar(
        preferences.get("favoriteChanges"),
        existing.filter((folder) => folder !== undefined),
        defaults,
      ),
    );
    preferences.set("systemSidebarAdopted", true);
  } catch (error) {
    logger.warn("Could not read the system's sidebar pins", error);
  }
}
