import { APP_NAME_SLUG } from "@instrument-org/shared";

import { isSettingsLink } from "./settings-links";

/**
 * Schemes a link in a reply never hands to another program: the ones the app
 * reads itself (the web, mail, files, its own address), the ones that run
 * code or reach the browser's insides, and the ones Chromium refuses to hand
 * to the OS (`ExternalProtocolHandler`'s denylist) together with the Windows
 * ones that have run code from a click (`ms-msdt`, `search-ms`). Every
 * flavor's own address is the app's too (`instrument-local`), checked apart.
 */
const NOT_APP_SCHEMES = new Set([
  "about",
  "afp",
  "blob",
  "chrome",
  "chrome-extension",
  "data",
  "devtools",
  "disk",
  "disks",
  "file",
  "ftp",
  "hcp",
  "http",
  "https",
  "ie.http",
  "its",
  "javascript",
  "mailto",
  "mk",
  "ms-cxh",
  "ms-cxh-full",
  "ms-help",
  "ms-its",
  "ms-msdt",
  "ms-officecmd",
  "nntp",
  "res",
  "search",
  "search-ms",
  "shell",
  "tel",
  "vbscript",
  "view-source",
  "vnd.ms.radio",
  "ws",
  "wss",
]);

/**
 * Whether a link is a place or route in Apple Maps. It is a web address, so a
 * chat read on any system can follow it: a Mac opens it in the Maps app, as an
 * iPhone does by itself, and elsewhere it is Maps' website. A `maps://` address
 * opens nowhere else, and Maps on a Mac ignores the same route written as one.
 */
export function isMapsLink(href: string): boolean {
  return /^https:\/\/maps\.apple\.com\/./i.test(href);
}

/**
 * Whether a link opens another app on the computer by that app's own address
 * (`slack://open`, `obsidian://open?vault=Notes`, `music://`), the way a page
 * hands one to the system. A one-letter scheme is a Windows drive, never an
 * app, and a settings link is drawn apart. Whether an app on this computer
 * opens it is the main process's to say.
 */
export function isOtherAppLink(href: string): boolean {
  const scheme = /^([a-z][a-z0-9+.-]+):/i.exec(href)?.[1]?.toLowerCase();
  return (
    scheme !== undefined &&
    !NOT_APP_SCHEMES.has(scheme) &&
    scheme !== APP_NAME_SLUG &&
    !scheme.startsWith(`${APP_NAME_SLUG}-`) &&
    !isSettingsLink(href) &&
    URL.canParse(href)
  );
}
