import {
  IMPORTABLE_BROWSERS,
  dataFolder,
} from "@/electron-main/browser-import/browsers";
import { devOnly } from "@/electron-main/rpc/base";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import fs from "node:fs/promises";
import { z } from "zod";

/**
 * A developer check of reading a browser's own folder: whether its folder
 * on this system reads as it is, and with `pick`, whether it reads after
 * the person picks it in the Open panel. With `apply`, the first profile's
 * bookmarks are filed as the start page's Import files them.
 */
export const browserImportProbe = devOnly
  .input(
    z.object({
      apply: z.boolean().optional(),
      browser: z
        .enum(IMPORTABLE_BROWSERS.map((browser) => browser.id))
        .default("chrome"),
      pick: z.boolean().optional(),
    }),
  )
  .handler(async ({ context, input }) => {
    const browser =
      IMPORTABLE_BROWSERS.find((each) => each.id === input.browser) ??
      IMPORTABLE_BROWSERS[0];
    const expected = dataFolder(browser);
    const before = expected
      ? await fs.readdir(expected).then(
          () => "readable",
          (error: unknown) => errorCode(error),
        )
      : "noFolderOnThisSystem";
    // Loaded here, so the reader stays out of what main loads at startup.
    const [
      { countItems },
      { readChromiumFolder },
      { readSafariProfiles },
      { importProfile, pickBrowserFolder },
    ] = await Promise.all([
      import("@/electron-main/browser-import/bookmark-ops"),
      import("@/electron-main/browser-import/chromium"),
      import("@/electron-main/browser-import/safari"),
      import("@/electron-main/browser-import/import-profile"),
    ]);
    let folder = expected;
    if (input.pick) {
      const chosen = await pickBrowserFolder(
        browser,
        getCallingWindow(context.webContentsId),
      );
      if (!chosen) {
        return { before, canceled: true, expected };
      }
      folder = chosen;
    }
    if (!folder) {
      return { before, expected };
    }
    try {
      const profiles =
        browser.family === "safari"
          ? (await readSafariProfiles(folder)).map((profile) => ({
              ...profile,
              extensions: [],
            }))
          : await readChromiumFolder(folder);
      const first = profiles[0];
      const applied =
        input.apply && first
          ? await importProfile({ browser, profile: first, profiles: 1 })
          : undefined;
      return {
        after: "readable",
        applied,
        before,
        expected,
        folder,
        profiles: profiles.map((profile) => ({
          bar: countItems(profile.bookmarks.bar),
          beside: countItems(profile.bookmarks.beside ?? []),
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
