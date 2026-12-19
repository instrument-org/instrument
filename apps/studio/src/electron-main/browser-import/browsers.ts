import { homeFolder } from "@instrument-org/workspace/test-copy";
import path from "node:path";

/**
 * The Chromium browsers whose own files import reads: each one's name and
 * where it keeps its profiles on each system. A browser not listed here, or
 * with no folder on the system the app runs on, has no direct way in; its
 * bookmarks come from an export file.
 */
export interface ChromiumBrowser {
  /** What the system calls it as the default browser, on any system, lowercase. */
  appNames: readonly string[];
  id: string;
  /** Its desktop entry on Linux, for its icon. */
  linuxDesktopId?: string;
  /** Its data folder under `~/.config` (`$XDG_CONFIG_HOME`) on Linux. */
  linuxFolder?: string;
  /** Its app's bundle identifier on a Mac. */
  macBundleId: string;
  /** Its data folder under `~/Library/Application Support` on a Mac. */
  macFolder: string;
  name: string;
  /**
   * Its program on Windows, under `%LOCALAPPDATA%` for an install for one
   * person or under Program Files for everyone, for its icon.
   */
  windowsExe?: string;
  /** Its data folder under `%LOCALAPPDATA%` on Windows. */
  windowsFolder?: string;
}

export const CHROMIUM_BROWSERS = [
  {
    appNames: ["google chrome", "chrome"],
    id: "chrome",
    linuxDesktopId: "google-chrome.desktop",
    linuxFolder: "google-chrome",
    macBundleId: "com.google.Chrome",
    macFolder: "Google/Chrome",
    name: "Chrome",
    windowsExe: "Google/Chrome/Application/chrome.exe",
    windowsFolder: "Google/Chrome/User Data",
  },
  {
    appNames: ["brave browser", "brave"],
    id: "brave",
    linuxDesktopId: "brave-browser.desktop",
    linuxFolder: "BraveSoftware/Brave-Browser",
    macBundleId: "com.brave.Browser",
    macFolder: "BraveSoftware/Brave-Browser",
    name: "Brave",
    windowsExe: "BraveSoftware/Brave-Browser/Application/brave.exe",
    windowsFolder: "BraveSoftware/Brave-Browser/User Data",
  },
  {
    appNames: ["microsoft edge"],
    id: "edge",
    linuxDesktopId: "microsoft-edge.desktop",
    linuxFolder: "microsoft-edge",
    macBundleId: "com.microsoft.edgemac",
    macFolder: "Microsoft Edge",
    name: "Microsoft Edge",
    windowsExe: "Microsoft/Edge/Application/msedge.exe",
    windowsFolder: "Microsoft/Edge/User Data",
  },
  {
    appNames: ["arc"],
    id: "arc",
    macBundleId: "company.thebrowser.Browser",
    macFolder: "Arc/User Data",
    name: "Arc",
  },
  {
    appNames: ["dia"],
    id: "dia",
    macBundleId: "company.thebrowser.dia",
    macFolder: "Dia/User Data",
    name: "Dia",
  },
  {
    appNames: ["vivaldi"],
    id: "vivaldi",
    linuxDesktopId: "vivaldi-stable.desktop",
    linuxFolder: "vivaldi",
    macBundleId: "com.vivaldi.Vivaldi",
    macFolder: "Vivaldi",
    name: "Vivaldi",
    windowsExe: "Vivaldi/Application/vivaldi.exe",
    windowsFolder: "Vivaldi/User Data",
  },
  {
    appNames: ["helium"],
    id: "helium",
    macBundleId: "net.imput.helium",
    macFolder: "net.imput.helium",
    name: "Helium",
  },
  {
    appNames: ["chromium"],
    id: "chromium",
    linuxDesktopId: "chromium.desktop",
    linuxFolder: "chromium",
    macBundleId: "org.chromium.Chromium",
    macFolder: "Chromium",
    name: "Chromium",
    windowsExe: "Chromium/Application/chrome.exe",
    windowsFolder: "Chromium/User Data",
  },
] as const satisfies readonly ChromiumBrowser[];

/** The system a data folder is looked up for, this one by default. */
export interface System {
  env: NodeJS.ProcessEnv;
  home: string;
  platform: NodeJS.Platform;
}

/**
 * A browser's data folder on this system, if it has one here: under a test
 * copy's stand-in home folder in a test copy.
 */
export function dataFolder(
  browser: ChromiumBrowser,
  system: System = {
    env: process.env,
    home: homeFolder(),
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
