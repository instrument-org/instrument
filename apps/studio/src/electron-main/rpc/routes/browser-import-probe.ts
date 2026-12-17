import {
  applyBookmarkOpsFromMain,
  readBookmarks,
} from "@/electron-main/bookmarks/serve-bookmarks";
import {
  CHROMIUM_BROWSERS,
  dataFolder,
} from "@/electron-main/browser-import/browsers";
import { devOnly } from "@/electron-main/rpc/base";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { dialog } from "electron";
import fs from "node:fs/promises";
import { z } from "zod";

/**
 * A developer check of reading a browser's own folder, ahead of the setup
 * step that will: whether its folder on this system reads as it is, and
 * with `pick`, whether it reads after the person picks it in the Open
 * panel. With `apply`, the first profile's bookmarks are filed into All
 * Bookmarks.
 */
export const browserImportProbe = devOnly
  .input(
    z.object({
      apply: z.boolean().optional(),
      browser: z
        .enum(CHROMIUM_BROWSERS.map((browser) => browser.id))
        .default("chrome"),
      pick: z.boolean().optional(),
    }),
  )
  .handler(async ({ context, input }) => {
    const browser =
      CHROMIUM_BROWSERS.find((each) => each.id === input.browser) ??
      CHROMIUM_BROWSERS[0];
    const expected = dataFolder(browser);
    const before = expected
      ? await fs.readdir(expected).then(
          () => "readable",
          (error: unknown) => errorCode(error),
        )
      : "noFolderOnThisSystem";
    let folder = expected;
    if (input.pick) {
      const parent = getCallingWindow(context.webContentsId);
      const options = {
        buttonLabel: "Import",
        defaultPath: expected,
        message: `Choose ${browser.name}'s folder to import from it.`,
        properties: ["openDirectory"],
      } satisfies Electron.OpenDialogOptions;
      const picked = await (parent
        ? dialog.showOpenDialog(parent, options)
        : dialog.showOpenDialog(options));
      const chosen = picked.filePaths[0];
      if (picked.canceled || !chosen) {
        return { before, canceled: true, expected };
      }
      folder = chosen;
    }
    if (!folder) {
      return { before, expected };
    }
    try {
      // Loaded here, so the reader stays out of what main loads at startup.
      const [{ countItems, importBookmarkOps }, { readChromiumFolder }] =
        await Promise.all([
          import("@/electron-main/browser-import/bookmark-ops"),
          import("@/electron-main/browser-import/chromium"),
        ]);
      const profiles = await readChromiumFolder(folder);
      const first = profiles[0];
      let applied: number | undefined;
      if (input.apply && first) {
        const { bookmarks } = await readBookmarks();
        const ops = importBookmarkOps({
          browser,
          existing: bookmarks,
          imported: first.bookmarks,
          profileDir: first.dir,
        });
        await applyBookmarkOpsFromMain(ops);
        applied = ops.length;
      }
      return {
        after: "readable",
        applied,
        before,
        expected,
        folder,
        profiles: profiles.map((profile) => ({
          bar: countItems(profile.bookmarks.bar),
          dir: profile.dir,
          extensions: profile.extensions.map(
            (extension) =>
              `${extension.name}${extension.skip ? ` (${extension.skip})` : ""}`,
          ),
          mobile: countItems(profile.bookmarks.mobile),
          name: profile.name,
          other: countItems(profile.bookmarks.other),
        })),
      };
    } catch (error) {
      return { after: errorCode(error), before, expected, folder };
    }
  });

function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error
    ? String(error.code)
    : String(error);
}
