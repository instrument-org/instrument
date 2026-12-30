import fs from "node:fs/promises";
import path from "node:path";

import { type ImportableBrowser, dataFolder, type System } from "./browsers";

/** The two file calls finding a browser makes. */
interface Files {
  readdir: (folder: string) => Promise<string[]>;
  stat: (file: string) => Promise<{ isFile: () => boolean }>;
}

/**
 * Which browsers in the table are installed, without reading anything macOS
 * guards. On Windows, Linux and macOS 26 and earlier a Chromium browser is installed
 * where its data folder has a profile (`Default` or `Profile N`) with a
 * `Bookmarks` file: a folder holding only `NativeMessagingHosts`, which
 * password managers and the like write for a browser whether or not it is
 * there, isn't one. macOS 27 refuses a read of a browser's folder until the
 * person picks it, and posts a "Data Access Blocked" notification for the
 * try, so there the app must be installed and a `stat` of the folder's
 * `Local State`, which it answers with no notification, must succeed.
 * Nothing in the folder is listed or read there. Safari is installed where
 * its app is: macOS answers nothing about its folder before the pick.
 */
export async function installedBrowsers<B extends ImportableBrowser>(
  browsers: readonly B[],
  {
    files = fs,
    installedMacApps,
    system,
  }: {
    files?: Files;
    /** The bundle identifiers among those given that name an installed app. */
    installedMacApps: (bundleIds: string[]) => Promise<Set<string>>;
    system: System & { version: string };
  },
): Promise<B[]> {
  const guarded = browsers.filter((browser) =>
    guardsBrowserFolder(browser, system),
  );
  const installedApps =
    guarded.length > 0
      ? await installedMacApps(guarded.map((browser) => browser.macBundleId))
      : new Set<string>();
  const found = await Promise.all(
    browsers.map(async (browser) => {
      const folder = dataFolder(browser, system);
      if (!folder) {
        return false;
      }
      if (guarded.includes(browser)) {
        return (
          installedApps.has(browser.macBundleId) &&
          (browser.family === "safari" ||
            (await files.stat(path.join(folder, "Local State")).then(
              () => true,
              () => false,
            )))
        );
      }
      return hasProfileWithBookmarks(folder, files);
    }),
  );
  return browsers.filter((_, index) => found[index]);
}

/**
 * Whether the system refuses a read of a browser's data folder until the
 * person picks it in the Open panel: Safari's on every macOS, and another
 * browser's on macOS 27 and later, told by its version and never by trying a
 * read.
 */
export function guardsBrowserFolder(
  browser: Pick<ImportableBrowser, "family">,
  system: { platform: NodeJS.Platform; version: string },
): boolean {
  return (
    system.platform === "darwin" &&
    (browser.family === "safari" ||
      Number.parseInt(system.version.split(".")[0] ?? "", 10) >= 27)
  );
}

async function hasProfileWithBookmarks(
  folder: string,
  files: Files,
): Promise<boolean> {
  const entries = await files.readdir(folder).catch(() => []);
  const profiles = entries.filter(
    (name) => name === "Default" || /^Profile \d+$/.test(name),
  );
  const found = await Promise.all(
    profiles.map((profile) =>
      files.stat(path.join(folder, profile, "Bookmarks")).then(
        (stats) => stats.isFile(),
        () => false,
      ),
    ),
  );
  return found.includes(true);
}

/**
 * The one browser the start page offers to import from, among those
 * installed: the default browser where it is one of them, else Chrome, else
 * the first in the table's order.
 */
export function chooseBrowser<B extends ImportableBrowser>(
  installed: readonly B[],
  /** What the system names its default browser, as `defaultBrowserName` answers. */
  defaultName: null | string,
): B | undefined {
  const named = defaultName?.toLowerCase();
  return (
    installed.find(
      (browser) => named !== undefined && browser.appNames.includes(named),
    ) ??
    installed.find((browser) => browser.id === "chrome") ??
    installed[0]
  );
}
