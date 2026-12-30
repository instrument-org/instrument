import {
  type ImportableBrowser,
  IMPORTABLE_BROWSERS,
  dataFolder,
} from "@/electron-main/browser-import/browsers";
import {
  chooseBrowser,
  guardsBrowserFolder,
  installedBrowsers,
} from "@/electron-main/browser-import/discover";
import { defaultBrowserName } from "@/electron-main/lib/default-browser";
import { getInstalledMacApps } from "@/electron-main/lib/file-open-target";
import {
  readBrowserFoldersPicked,
  setBrowserFolderPicked,
} from "@/electron-main/stores/machine/state";
import {
  noteBrowserImport,
  readBrowserImports,
} from "@/electron-main/stores/workspace/state";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { homeFolder } from "@instrument-org/workspace/test-copy";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { base } from "../base";

/**
 * The start page's Import row: which browser it offers, that browser's
 * profiles, and importing one of them into the bookmarks. Where macOS guards
 * the browser's folder (`guardsBrowserFolder`), it is read only once the
 * person has pressed Import and picked it in the Open panel; everywhere else
 * it is read directly.
 */

const ProfileSchema = z.object({
  /** How many bookmarks it has, in every root. */
  bookmarks: z.number(),
  dir: z.string(),
  email: z.string().optional(),
  /** Imported into this workspace on this computer already. */
  imported: z.boolean(),
  name: z.string(),
});

const BrowserIdSchema = z.enum(
  IMPORTABLE_BROWSERS.map((browser) => browser.id),
);

function system() {
  return {
    env: process.env,
    home: homeFolder(),
    platform: process.platform,
    version: process.getSystemVersion(),
  };
}

function browserOf(id: string): ImportableBrowser {
  return (
    IMPORTABLE_BROWSERS.find((browser) => browser.id === id) ??
    IMPORTABLE_BROWSERS[0]
  );
}

/** Whether the browser's folder can be read now without the Open panel. */
function readsWithoutPick(browser: ImportableBrowser): boolean {
  return (
    !guardsBrowserFolder(browser, system()) ||
    readBrowserFoldersPicked().includes(browser.id)
  );
}

/** The reader for the files the browser keeps. */
async function profileReader(browser: ImportableBrowser) {
  if (browser.family === "safari") {
    const { readSafariProfiles } =
      await import("@/electron-main/browser-import/safari");
    return readSafariProfiles;
  }
  const { readChromiumProfiles } =
    await import("@/electron-main/browser-import/chromium");
  return readChromiumProfiles;
}

/**
 * Whether Safari's folder is open to the app already, which connecting its
 * bookmarks and history to chats does too. Asked only once the person has
 * pressed Import: the two are separate choices, and macOS refuses with no
 * notice where it isn't open.
 */
async function safariIsOpen(browser: ImportableBrowser): Promise<boolean> {
  const folder = browser.family === "safari" ? dataFolder(browser) : undefined;
  return (
    folder !== undefined &&
    (await fs.readdir(folder).then(
      () => true,
      () => false,
    ))
  );
}

/**
 * The browser's profiles with how many bookmarks each has and whether it
 * was imported. Throws where the folder can't be read; where macOS guards it
 * that forgets the pick, so the next Import opens the panel again.
 */
async function profilesOf(browser: ImportableBrowser) {
  const folder = dataFolder(browser);
  if (!folder) {
    return [];
  }
  const [readProfiles, { bookmarkCount }] = await Promise.all([
    profileReader(browser),
    import("@/electron-main/browser-import/bookmark-ops"),
  ]);
  try {
    const imported = readBrowserImports()[browser.id] ?? [];
    const profiles = await readProfiles(folder);
    return profiles.map((profile) => ({
      bookmarks: bookmarkCount(profile.bookmarks),
      dir: profile.dir,
      ...(profile.email === undefined ? {} : { email: profile.email }),
      imported: imported.includes(profile.dir),
      name: profile.name,
      profile,
    }));
  } catch (error) {
    if (guardsBrowserFolder(browser, system())) {
      setBrowserFolderPicked(browser.id, false);
    }
    throw error;
  }
}

/**
 * The browser the row names, with its icon, and its profiles; `profiles`
 * is null where its folder can't be read until the person picks it. Null
 * where no browser in the table is installed.
 */
const offer = base
  .output(
    z
      .object({
        browser: z.object({
          iconUrl: z.string().nullable(),
          id: BrowserIdSchema,
          name: z.string(),
        }),
        profiles: z.array(ProfileSchema).nullable(),
      })
      .nullable(),
  )
  .handler(async () => {
    const installed = await installedBrowsers(IMPORTABLE_BROWSERS, {
      installedMacApps: getInstalledMacApps,
      system: system(),
    });
    const browser = chooseBrowser(installed, defaultBrowserName());
    if (!browser) {
      return null;
    }
    const { browserIconUrl } =
      await import("@/electron-main/browser-import/icon");
    const profiles = readsWithoutPick(browser)
      ? await profilesOf(browser).then(
          (found) => found.map(({ profile: _, ...rest }) => rest),
          () => (guardsBrowserFolder(browser, system()) ? null : []),
        )
      : null;
    return {
      browser: {
        iconUrl: await browserIconUrl(browser),
        id: browser.id,
        name: browser.name,
      },
      profiles,
    };
  });

/**
 * The browser's profiles, after the Open panel where its folder can't be
 * read until the person picks it. `canceled` when they closed the panel,
 * `otherFolder` when they picked a folder that isn't the browser's.
 */
const open = base
  .input(z.object({ browser: BrowserIdSchema }))
  .output(
    z.union([
      z.object({ canceled: z.literal(true) }),
      z.object({ otherFolder: z.literal(true) }),
      z.object({ profiles: z.array(ProfileSchema) }),
    ]),
  )
  .handler(async ({ context, input }) => {
    const browser = browserOf(input.browser);
    if (!readsWithoutPick(browser) && !(await safariIsOpen(browser))) {
      const { pickBrowserFolder } =
        await import("@/electron-main/browser-import/import-profile");
      const chosen = await pickBrowserFolder(
        browser,
        getCallingWindow(context.webContentsId),
      );
      if (!chosen) {
        return { canceled: true as const };
      }
      const expected = dataFolder(browser) ?? "";
      const relative = path.relative(path.resolve(chosen), expected);
      if (relative.startsWith("..") || path.isAbsolute(relative)) {
        return { otherFolder: true as const };
      }
    }
    if (!readsWithoutPick(browser)) {
      setBrowserFolderPicked(browser.id, true);
    }
    const profiles = await profilesOf(browser);
    return { profiles: profiles.map(({ profile: _, ...rest }) => rest) };
  });

/** Imports one of the browser's profiles, answering how many bookmarks were new. */
const importProfile = base
  .input(z.object({ browser: BrowserIdSchema, profile: z.string() }))
  .output(z.object({ added: z.number() }))
  .handler(async ({ input }) => {
    const browser = browserOf(input.browser);
    const profiles = await profilesOf(browser);
    const found = profiles.find((each) => each.dir === input.profile);
    if (!found) {
      throw new Error(`No profile ${input.profile} in ${browser.name}`);
    }
    const { importProfile: fileProfile } =
      await import("@/electron-main/browser-import/import-profile");
    const added = await fileProfile({
      browser,
      profile: found.profile,
      profiles: profiles.filter((each) => each.bookmarks > 0).length,
    });
    noteBrowserImport(browser.id, found.dir);
    return { added };
  });

export const browserImport = { import: importProfile, offer, open };
