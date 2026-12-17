import os from "node:os";
import path from "node:path";

/**
 * The Chromium browsers whose own files import reads: each one's name and
 * where it keeps its profiles on each system. A browser not listed here, or
 * with no folder on the system the app runs on, has no direct way in; its
 * bookmarks come from an export file.
 */
export interface ChromiumBrowser {
  id: string;
  /** Its data folder under `~/.config` (`$XDG_CONFIG_HOME`) on Linux. */
  linuxFolder?: string;
  /** Its data folder under `~/Library/Application Support` on a Mac. */
  macFolder: string;
  name: string;
  /** Its data folder under `%LOCALAPPDATA%` on Windows. */
  windowsFolder?: string;
}

export const CHROMIUM_BROWSERS = [
  {
    id: "chrome",
    linuxFolder: "google-chrome",
    macFolder: "Google/Chrome",
    name: "Chrome",
    windowsFolder: "Google/Chrome/User Data",
  },
  {
    id: "brave",
    linuxFolder: "BraveSoftware/Brave-Browser",
    macFolder: "BraveSoftware/Brave-Browser",
    name: "Brave",
    windowsFolder: "BraveSoftware/Brave-Browser/User Data",
  },
  {
    id: "edge",
    linuxFolder: "microsoft-edge",
    macFolder: "Microsoft Edge",
    name: "Microsoft Edge",
    windowsFolder: "Microsoft/Edge/User Data",
  },
  { id: "arc", macFolder: "Arc/User Data", name: "Arc" },
  { id: "dia", macFolder: "Dia/User Data", name: "Dia" },
  {
    id: "vivaldi",
    linuxFolder: "vivaldi",
    macFolder: "Vivaldi",
    name: "Vivaldi",
    windowsFolder: "Vivaldi/User Data",
  },
  { id: "helium", macFolder: "net.input.helium", name: "Helium" },
  {
    id: "chromium",
    linuxFolder: "chromium",
    macFolder: "Chromium",
    name: "Chromium",
    windowsFolder: "Chromium/User Data",
  },
] as const satisfies readonly ChromiumBrowser[];

/** The system a data folder is looked up for, this one by default. */
interface System {
  env: NodeJS.ProcessEnv;
  home: string;
  platform: NodeJS.Platform;
}

/** A browser's data folder on this system, if it has one here. */
export function dataFolder(
  browser: ChromiumBrowser,
  system: System = {
    env: process.env,
    home: os.homedir(),
    platform: process.platform,
  },
): string | undefined {
  const { env, home, platform } = system;
  if (platform === "darwin") {
    return path.join(
      home,
      // oxlint-disable-next-line studio/no-os-words -- a path on a Mac, never shown
      "Library",
      "Application Support",
      browser.macFolder,
    );
  }
  if (platform === "win32") {
    return browser.windowsFolder
      ? path.join(
          // oxlint-disable-next-line studio/no-os-words -- a path on Windows, never shown
          env.LOCALAPPDATA || path.join(home, "AppData", "Local"),
          browser.windowsFolder,
        )
      : undefined;
  }
  if (platform === "linux") {
    return browser.linuxFolder
      ? path.join(
          env.XDG_CONFIG_HOME || path.join(home, ".config"),
          browser.linuxFolder,
        )
      : undefined;
  }
  return undefined;
}
