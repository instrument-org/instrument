import os from "node:os";
import path from "node:path";

/**
 * The Chromium browsers whose own files import reads: each one's name and
 * where it keeps its profiles. A browser not listed here has no direct way
 * in; its bookmarks come from an export file.
 */
export interface ChromiumBrowser {
  id: string;
  /** Its data folder under `~/Library/Application Support` on a Mac. */
  macFolder: string;
  name: string;
}

export const CHROMIUM_BROWSERS = [
  { id: "chrome", macFolder: "Google/Chrome", name: "Chrome" },
  { id: "brave", macFolder: "BraveSoftware/Brave-Browser", name: "Brave" },
  { id: "edge", macFolder: "Microsoft Edge", name: "Microsoft Edge" },
  { id: "arc", macFolder: "Arc/User Data", name: "Arc" },
  { id: "dia", macFolder: "Dia/User Data", name: "Dia" },
  { id: "vivaldi", macFolder: "Vivaldi", name: "Vivaldi" },
  { id: "helium", macFolder: "net.input.helium", name: "Helium" },
  { id: "chromium", macFolder: "Chromium", name: "Chromium" },
] as const satisfies readonly ChromiumBrowser[];

/** A browser's data folder on this Mac. */
export function macDataFolder(browser: ChromiumBrowser): string {
  return path.join(
    os.homedir(),
    // oxlint-disable-next-line studio/no-os-words -- a path on a Mac, never shown
    "Library",
    "Application Support",
    browser.macFolder,
  );
}
