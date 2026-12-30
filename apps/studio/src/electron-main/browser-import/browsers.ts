import { homeFolder } from "@instrument-org/workspace/test-copy";
import path from "node:path";

/**
 * The browsers whose own files import reads: each one's name and where it
 * keeps its profiles on each system. A browser not listed here, or
 * with no folder on the system the app runs on, has no direct way in; its
 * bookmarks come from an export file.
 */
export interface ImportableBrowser {
  /** What the system calls it as the default browser, on any system, lowercase. */
  appNames: readonly string[];
  /** Whose files it keeps, which says how they are read. */
  family: "chromium" | "safari";
  id: string;
  /** Its desktop entry on Linux, for its icon. */
  linuxDesktopId?: string;
  /** Its data folder under `~/.config` (`$XDG_CONFIG_HOME`) on Linux. */
  linuxFolder?: string;
  /** Its app's bundle identifier on a Mac. */
  macBundleId: string;
  /** Its data folder under `~/Library` on a Mac. */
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

export const IMPORTABLE_BROWSERS = [
  {
    appNames: ["google chrome", "chrome"],
    family: "chromium",
    id: "chrome",
    linuxDesktopId: "google-chrome.desktop",
    linuxFolder: "google-chrome",
    macBundleId: "com.google.Chrome",
    macFolder: "Application Support/Google/Chrome",
    name: "Chrome",
    windowsExe: "Google/Chrome/Application/chrome.exe",
    windowsFolder: "Google/Chrome/User Data",
  },
  {
    appNames: ["brave browser", "brave"],
    family: "chromium",
    id: "brave",
    linuxDesktopId: "brave-browser.desktop",
    linuxFolder: "BraveSoftware/Brave-Browser",
    macBundleId: "com.brave.Browser",
    macFolder: "Application Support/BraveSoftware/Brave-Browser",
    name: "Brave",
    windowsExe: "BraveSoftware/Brave-Browser/Application/brave.exe",
    windowsFolder: "BraveSoftware/Brave-Browser/User Data",
  },
  {
    appNames: ["microsoft edge"],
    family: "chromium",
    id: "edge",
    linuxDesktopId: "microsoft-edge.desktop",
    linuxFolder: "microsoft-edge",
    macBundleId: "com.microsoft.edgemac",
    macFolder: "Application Support/Microsoft Edge",
    name: "Microsoft Edge",
    windowsExe: "Microsoft/Edge/Application/msedge.exe",
    windowsFolder: "Microsoft/Edge/User Data",
  },
  {
    appNames: ["arc"],
    family: "chromium",
    id: "arc",
    macBundleId: "company.thebrowser.Browser",
    macFolder: "Application Support/Arc/User Data",
    name: "Arc",
  },
  {
    appNames: ["dia"],
    family: "chromium",
    id: "dia",
    macBundleId: "company.thebrowser.dia",
    macFolder: "Application Support/Dia/User Data",
    name: "Dia",
  },
  {
    appNames: ["vivaldi"],
    family: "chromium",
    id: "vivaldi",
    linuxDesktopId: "vivaldi-stable.desktop",
    linuxFolder: "vivaldi",
    macBundleId: "com.vivaldi.Vivaldi",
    macFolder: "Application Support/Vivaldi",
    name: "Vivaldi",
    windowsExe: "Vivaldi/Application/vivaldi.exe",
    windowsFolder: "Vivaldi/User Data",
  },
  {
    appNames: ["helium"],
    family: "chromium",
    id: "helium",
    macBundleId: "net.imput.helium",
    macFolder: "Application Support/net.imput.helium",
    name: "Helium",
  },
  {
    appNames: ["chromium"],
    family: "chromium",
    id: "chromium",
    linuxDesktopId: "chromium.desktop",
    linuxFolder: "chromium",
    macBundleId: "org.chromium.Chromium",
    macFolder: "Application Support/Chromium",
    name: "Chromium",
    windowsExe: "Chromium/Application/chrome.exe",
    windowsFolder: "Chromium/User Data",
  },
  {
    appNames: ["safari"],
    family: "safari",
    id: "safari",
    macBundleId: "com.apple.Safari",
    macFolder: "Safari",
    name: "Safari",
  },
] as const satisfies readonly ImportableBrowser[];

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
  browser: ImportableBrowser,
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
