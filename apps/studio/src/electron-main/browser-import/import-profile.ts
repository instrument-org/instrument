import {
  applyBookmarkOpsFromMain,
  readBookmarks,
} from "@/electron-main/bookmarks/serve-bookmarks";
import { type BrowserWindow, dialog } from "electron";

import { type ImportableBrowser, dataFolder } from "./browsers";
import { importBookmarkOps } from "./bookmark-ops";
import { type ProfileBookmarks } from "./chromium";

/**
 * Opens the Open panel on a browser's data folder, so one click on Import
 * picks it, which where macOS guards the folder is what lets the app read it
 * from then on.
 * Answers the folder picked, or nothing when the person canceled.
 */
export async function pickBrowserFolder(
  browser: ImportableBrowser,
  parent: BrowserWindow | null,
): Promise<string | undefined> {
  const options = {
    buttonLabel: "Import",
    defaultPath: dataFolder(browser),
    message: `Choose ${browser.name}’s folder to import from it.`,
    properties: ["openDirectory"],
  } satisfies Electron.OpenDialogOptions;
  const picked = await (parent
    ? dialog.showOpenDialog(parent, options)
    : dialog.showOpenDialog(options));
  return picked.canceled ? undefined : picked.filePaths[0];
}

/**
 * Files a profile's bookmarks into the bookmarks store, answering how many
 * bookmarks were new. `profiles` is every profile the browser has with
 * bookmarks, which says whether the folder is named for the profile.
 */
export async function importProfile({
  browser,
  profile,
  profiles,
}: {
  browser: ImportableBrowser;
  profile: ProfileBookmarks;
  profiles: number;
}): Promise<number> {
  const { bookmarks } = await readBookmarks();
  const ops = importBookmarkOps({
    browser,
    existing: bookmarks,
    imported: profile.bookmarks,
    profileDir: profile.dir,
    ...(profiles > 1 ? { profileName: profile.name } : {}),
  });
  if (ops.length > 0) {
    await applyBookmarkOpsFromMain(ops);
  }
  return ops.filter((op) => op.type === "add").length;
}
