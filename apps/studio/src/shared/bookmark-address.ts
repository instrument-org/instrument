import { type WindowTab } from "@/shared/window/window-tab";
import { filesLocationOf } from "@/shared/window/file-tabs";
import {
  fileUrlOf,
  hostPathOfFileUrl,
  movedHostAddress,
} from "@/shared/file-url";
import { copyableOf } from "@/shared/open-target";
import { matchScreen } from "@/shared/window/window-href";
import { missingHref } from "@/shared/window/missing-page";
import { fileHref, folderHref } from "@/shared/computer-href";
import { instrumentAddressOf } from "@/shared/instrument-screens";
import {
  expandHomePath,
  filePathOfInstrumentLink,
  instrumentLinkOf,
  isInstrumentAddress,
  isWebAddress,
  onlyPathOfFilesLink,
} from "@instrument-org/shared";
import { windowApi } from "@/shared/window-api";

/**
 * A tab's address, the one thing a bookmark keeps and a link names, the
 * truest one it has: a page's own, a file's or a folder's `file://` address
 * (the one the field shows and copies for a file), and for anything else the
 * app shows, which has no other, the address `instrumentAddressOf` gives it (`instrument://chat/<id>`,
 * `instrument://screen/<name>`, `instrument://settings/<part>`). Nothing for
 * a tab with nothing to keep: a new tab, a new chat, the recents.
 */
export function addressOfTab(
  tab: Pick<WindowTab, "kind"> & { href?: string; url?: string | undefined },
  home: string | undefined = homeDir(),
): string | undefined {
  if (tab.kind === "page") {
    return tab.url && tab.url !== "about:blank" ? tab.url : undefined;
  }
  if (tab.href === undefined) {
    return undefined;
  }
  const screen = matchScreen(tab.href);
  switch (screen.kind) {
    case "computer": {
      if (screen.file !== undefined) {
        return fileAddressOf(expandHomePath(screen.file, home));
      }
      const location = filesLocationOf(screen, home);
      return location.kind === "folder"
        ? fileAddressOf(location.path, { isFolder: true })
        : undefined;
    }
    case "debug":
    case "inbox":
    case "unknown": {
      return undefined;
    }
    case "activity":
    case "app":
    case "apps":
    case "bookmarks":
    case "browser":
    case "chat":
    case "chatLink":
    case "chatOfSession":
    case "chats":
    case "context":
    case "extensions":
    case "group":
    case "help":
    case "memory":
    case "namedScreen":
    case "project":
    case "projects":
    case "scheduled":
    case "setting":
    case "settings":
    case "skill":
    case "tabGroup":
    case "task":
    case "windowTab": {
      return instrumentAddressOf(tab.href);
    }
  }
}

/**
 * The address of a file or a folder on this computer: its `file://` address,
 * the one a browser opens it at (`fileUrlOf`), a folder's ending in a slash.
 */
export function fileAddressOf(
  hostPath: string,
  { isFolder = false }: { isFolder?: boolean } = {},
): string {
  const url = fileUrlOf(hostPath);
  return isFolder && !url.endsWith("/") ? `${url}/` : url;
}

/**
 * What a kept address's Copy row says and puts on the clipboard: a file's or
 * a folder's path on this computer, as every menu over one has it
 * (`copyableOf`), and the address itself otherwise.
 */
export function copyableOfAddress(address: string): {
  label: string;
  value: string;
} {
  const target = targetOfAddress(address);
  return (
    (target?.kind === "path" ? copyableOf(target) : undefined) ?? {
      label: "Copy Link",
      value: address,
    }
  );
}

/** What an address opens: a page, a screen of the app by its href, or a file or folder by its path. */
export type AddressTarget =
  | { href: string; kind: "screen" }
  | { isFolder: boolean; kind: "path"; path: string }
  | { kind: "page"; url: string };

/**
 * What an address opens. A `file://` address names a file or a folder, as the
 * address field reads one typed there, and so does the
 * `instrument://file/<path>` an earlier build kept, and a link to one path
 * (`instrument://files?path=<path>`); a `file://` address to a
 * place in a page (`?frame=2`, `#part`) is a page, since only the page
 * reaches it. An `instrument://` address this build does not know opens a
 * tab that says the page isn't there (`missingHref`). Anything else that is
 * not the app's own is a page.
 */
export function targetOfAddress(address: string): AddressTarget | undefined {
  if (/^file:/i.test(address)) {
    return isPlaceInPage(address)
      ? { kind: "page", url: address }
      : pathTarget(hostPathOfFileUrl(address));
  }
  if (!isInstrumentAddress(address)) {
    return { kind: "page", url: address };
  }
  return (
    namedTargetOf(address) ?? {
      href: missingHref(address),
      kind: "screen",
    }
  );
}

/**
 * Whether an address let go of on the window opens anything: a web page, a
 * file or folder, or what an `instrument://` address names. Anything else a
 * drag carries is refused, above all a picture's own address: the app's
 * icons and files come over its own protocol, which names nothing a tab
 * shows, and a `data:`, `blob:` or extension address is no page to open.
 */
export function opensWhenDropped(address: string): boolean {
  if (!URL.canParse(address)) {
    return false;
  }
  if (isWebAddress(address) || /^file:/i.test(address)) {
    return true;
  }
  return isInstrumentAddress(address) && namedTargetOf(address) !== undefined;
}

/** What an `instrument://` address names: a screen, or a file or folder by its path. */
function namedTargetOf(address: string): AddressTarget | undefined {
  const link = instrumentLinkOf(address);
  if (link) {
    return { href: link.href, kind: "screen" };
  }
  const linkPath = filePathOfInstrumentLink(address);
  return pathTarget(
    linkPath === undefined
      ? onlyPathOfFilesLink(address, homeDir())
      : hostPathOfLinkPath(linkPath),
  );
}

/**
 * The path an `instrument://file/` address names as the computer spells it,
 * as `hostPathOfFileUrl` reads a `file:` address's: a Windows path without
 * the leading slash the link form puts in front of its drive letter, and
 * `~` read as home.
 */
function hostPathOfLinkPath(linkPath: string): string {
  const drive = /^\/([a-z]:)(\/.*)?$/i.exec(linkPath);
  if (drive) {
    return `${drive[1] ?? ""}${(drive[2] ?? "/").replaceAll("/", "\\")}`;
  }
  return expandHomePath(linkPath.replace(/^\/(?=~(?:\/|$))/, ""), homeDir());
}

/**
 * A path as an address names it, a folder's by the separator after it. A
 * drive's top keeps its separator, since `C:` alone is the current folder on
 * that drive.
 */
function pathTarget(path: string | undefined): AddressTarget | undefined {
  if (path === undefined || path === "") {
    return undefined;
  }
  const isFolder = path.length > 1 && /[/\\]$/.test(path);
  const isDriveTop = /^[a-z]:[/\\]$/i.test(path);
  return {
    isFolder,
    kind: "path",
    path: isFolder && !isDriveTop ? path.slice(0, -1) : path,
  };
}

/**
 * A kept address with the file or folder it names put where `where` says
 * that is now, however it names one (`targetOfAddress`), and any other
 * address as it was.
 */
export function movedAddress(
  address: string,
  where: (hostPath: string) => string,
): string {
  if (/^file:/i.test(address)) {
    return movedHostAddress(address, where);
  }
  const target = targetOfAddress(address);
  if (target?.kind !== "path") {
    return address;
  }
  const moved = where(target.path);
  return moved === target.path ? address : fileAddressOf(moved, target);
}

/** Whether a `file://` address names a place in its page, by a query or a fragment. */
function isPlaceInPage(address: string): boolean {
  if (!URL.canParse(address)) {
    return false;
  }
  const url = new URL(address);
  return url.search !== "" || url.hash !== "";
}

/** The screen href a file or folder opens at in Files. */
export function hrefOfPath({
  isFolder,
  path,
}: Extract<AddressTarget, { kind: "path" }>): string {
  return isFolder ? folderHref(path) : fileHref(path);
}

/**
 * The paths of the files and folders kept as bookmarks, as `sameAddress`
 * reads each address: a folder's without its separator. A view of many
 * files marks the kept ones by these rather than reading every bookmark for
 * each row.
 */
export function keptPaths(bookmarks: readonly { url: string }[]): Set<string> {
  return new Set(
    bookmarks.flatMap((bookmark) => {
      const target = targetOfAddress(bookmark.url);
      return target?.kind === "path" ? [target.path] : [];
    }),
  );
}

/**
 * Whether two addresses name the same thing: a file or a folder by its path
 * however it is spelled (`file://` or the `instrument://file` an earlier
 * build kept, a folder's slash, encoding), the app's own however a reply
 * spelled it (the scheme of another build), and a page's as a browser reads
 * it.
 */
export function sameAddress(a: string, b: string): boolean {
  return a === b || addressKey(a) === addressKey(b);
}

/** What an address names, as one string that is equal for two addresses exactly when `sameAddress` says they name the same thing. */
export function addressKey(address: string): string {
  const target = targetOfAddress(address);
  if (target?.kind === "path") {
    return `path:${target.path}`;
  }
  if (!URL.canParse(address)) {
    return address;
  }
  if (!isInstrumentAddress(address)) {
    return new URL(address).href;
  }
  const parsed = new URL(address);
  let path = parsed.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Taken as written.
  }
  return `${parsed.host.toLowerCase()}:${withoutTrailingSlash(path)}`;
}

function withoutTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

/** The home folder, which a path from `~` is read against; none outside the app. */
function homeDir(): string | undefined {
  return windowApi()?.homeDir;
}
