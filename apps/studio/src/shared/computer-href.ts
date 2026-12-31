import { joinHostPath, relativeHostPath } from "@/shared/window/host-path";
import { expandHomePath } from "@instrument-org/shared";
import {
  defaultParseSearch,
  defaultStringifySearch,
} from "@tanstack/react-router";

/** A file Files draws as its page, at its `file://` address: an HTML file, as `getFileType` names one. */
const PAGE_FILE = /\.html?$/i;

/**
 * The page of a PDF a link's fragment names (`#page=4`), or nothing for one
 * naming none and for any other file.
 */
export function pdfPageOf(hostPath: string, place: string): number | undefined {
  const page = /\.pdf$/i.test(hostPath)
    ? /#(?:.*&)?page=0*([1-9]\d*)(?:&|$)/.exec(place)?.[1]
    : undefined;
  return page === undefined ? undefined : Number(page);
}

/**
 * The address of a file's tab: the folder view with the file open in it, by
 * where the file is on the computer. A page's file is shown as the page, and
 * `source` asks for its text instead. `version` is a copy a chat kept of the file, shown over it. `page` is the
 * page a PDF opens at, and `time` the moment in seconds a video starts at. `place` is the place in a page's file a link named,
 * its query and fragment (`?frame=2#notes`), which the page loads at; a
 * PDF's names the page it opens at (`#page=4`), and any other file has no
 * place, and drops it. `fromLink` is a file a link from
 * outside named while nothing was at it, whose page is drawn only once it is
 * found unmarked.
 */
export function fileHref(
  hostPath: string,
  {
    fromLink = false,
    place,
    page = place === undefined ? undefined : pdfPageOf(hostPath, place),
    source = false,
    time,
    version,
  }: {
    fromLink?: boolean;
    page?: number | undefined;
    place?: string | undefined;
    source?: boolean;
    time?: number;
    version?: string;
  } = {},
) {
  const inPage =
    place !== undefined && /^[?#]/.test(place) && PAGE_FILE.test(hostPath)
      ? `&place=${encodeURIComponent(place)}`
      : "";
  return `/files?file=${encodeURIComponent(hostPath)}&path=&root=~${fromLink ? "&fromLink=true" : ""}${source ? "&source=true" : ""}${version === undefined ? "" : `&version=${encodeURIComponent(version)}`}${page === undefined ? "" : `&page=${page}`}${time === undefined ? "" : `&time=${time}`}${inPage}`;
}

/** What a file's address says of where in it the tab stands, of which a file has one. */
const PLACE_KEYS = ["place", "page", "time"] as const;

/**
 * Where a tab standing at `shown` goes for an address asking a place in its
 * file it does not stand at (`place`, `page` or `time` in `fileHref`): its own
 * address at that place, so the rest of its step stays as the person left it,
 * and nothing for an address asking no new place. What a link to a place walks
 * the tab already showing the file to.
 */
export function walkedToPlace(
  asked: string,
  shown: string,
): string | undefined {
  const want = new URL(asked, "http://tabs").searchParams;
  const have = new URL(shown, "http://tabs").searchParams;
  const key = PLACE_KEYS.find((each) => want.has(each));
  const place = key && want.get(key);
  if (!key || !place || place === have.get(key)) {
    return undefined;
  }
  const at = shown.indexOf("?");
  const kept = (at === -1 ? "" : shown.slice(at + 1))
    .split("&")
    .filter((pair) => pair !== "" && !pair.startsWith(`${key}=`));
  return `${at === -1 ? shown : shown.slice(0, at)}?${[...kept, `${key}=${encodeURIComponent(place)}`].join("&")}`;
}

/**
 * The place above every disk: This PC, the Finder's Computer, GNOME's Other
 * Locations. Stands where a root folder stands, as the recents do, and lists
 * the disks rather than a folder.
 */
export const COMPUTER_ROOT = "computer:";

/**
 * The place that is not a folder: the files the person opened, wherever they
 * live. Stands where a root folder stands, so the browser opens on it the way
 * it opens on Home.
 */
export const RECENTS_ROOT = "recents:";

/**
 * The address of a folder's tab: the folder view standing in it.
 *
 * Rooted there rather than opened under the home folder, so the columns start
 * at the folder that was handed over instead of at the walk down to it. Takes
 * the path on the Mac, which is what the view is rooted by, and every other
 * way into a folder in this window -- a place on the home page, a path typed
 * into the omnibar -- arrives at the same address. `select` names something
 * in the folder to open with selected: a file shown in its folder. `path`
 * opens a folder under the root instead, as a prefix: `Documents/`.
 *
 * Written the way the router writes a search, which quotes a value it would
 * otherwise read back as JSON, so a file named `2024` or `true` is selected
 * by its name.
 */
export function folderHref(
  hostPath: string,
  { path = "", select }: { path?: string; select?: string } = {},
) {
  return `/files${defaultStringifySearch({ path, root: hostPath, select })}`;
}

/**
 * The query keys of a Files address that name a folder or a file by its
 * path; `tree` is one earlier builds wrote, kept in tabs and history.
 */
const FILES_ADDRESS_PATHS = new Set(["file", "root", "tree"]);

/**
 * A Files address (`/files?root=<path>`) with the folder or file each of its
 * paths names put where `where` says that path is now; any other address,
 * and an address naming nothing `where` moves, as it was. The folder it
 * stands in and what is selected are written below its root, so one that
 * moved is written below it still, or, gone from under the root, becomes the
 * root. `home` is the home folder a root written `~` is read against.
 */
export function movedFilesAddress(
  address: string,
  where: (hostPath: string) => string,
  home?: string,
): string {
  if (!address.startsWith("/files?")) {
    return address;
  }
  const at = address.indexOf("?");
  const pairs = address
    .slice(at + 1)
    .split("&")
    .map((pair) => {
      const equals = pair.indexOf("=");
      const key = pair.slice(0, equals);
      if (equals === -1 || !FILES_ADDRESS_PATHS.has(key)) {
        return pair;
      }
      // Written by `fileHref` with each space as `%20`, or by the router
      // (`folderHref`) as a form is, each space a `+`; written back the way
      // it was found.
      const value = pair.slice(equals + 1);
      let hostPath: string;
      try {
        hostPath = decodeURIComponent(value.replaceAll("+", " "));
      } catch {
        return pair;
      }
      const moved = where(hostPath);
      if (moved === hostPath) {
        return pair;
      }
      const encoded = encodeURIComponent(moved);
      return `${key}=${value.includes("+") ? encoded.replaceAll("%20", "+") : encoded}`;
    });
  const query = new Map(pairs.map((pair) => [pair.split("=")[0], pair]));
  for (const [key, value] of Object.entries(
    movedBelowRoot(defaultParseSearch(address.slice(at)), where, home),
  )) {
    query.set(key, defaultStringifySearch({ [key]: value }).slice(1));
  }
  return `${address.slice(0, at)}?${[...query.values()].filter(Boolean).join("&")}`;
}

/**
 * What a move changes of a Files address's folder and selection, both written
 * below its root: nothing where they are at the same place below the root,
 * wherever the root itself went.
 */
export function movedBelowRoot(
  { path, root, select }: { path?: unknown; root?: unknown; select?: unknown },
  where: (hostPath: string) => string,
  home: string | undefined,
): { path?: string; root?: string; select?: string | undefined } {
  const base = expandHomePath(typeof root === "string" ? root : "~", home);
  const movedBase = where(base);
  /** Where a prefix below the root is now, below `under`; undefined when it is not there. */
  const below = (prefix: string, under: string) => {
    const hostPath = joinHostPath(base, prefix);
    const moved = where(hostPath);
    if (moved === hostPath && under === base) {
      return prefix;
    }
    const relative = relativeHostPath(under, moved);
    return relative === null
      ? undefined
      : `${relative}${prefix.endsWith("/") ? "/" : ""}`;
  };
  const selected = typeof select === "string" && select !== "" ? select : null;
  const movedPath =
    typeof path === "string" && path !== "" ? below(path, movedBase) : path;
  if (typeof path === "string" && movedPath === undefined) {
    const folder = where(joinHostPath(base, path));
    return {
      path: "",
      root: folder,
      ...(selected === null ? {} : { select: below(selected, folder) }),
    };
  }
  const movedSelect = selected === null ? null : below(selected, movedBase);
  return {
    ...(typeof movedPath === "string" && movedPath !== path
      ? { path: movedPath }
      : {}),
    ...(movedSelect === selected ? {} : { select: movedSelect ?? undefined }),
  };
}

/**
 * Whether a path with nothing at it names a folder, read from how it is
 * written: one ending in a separator does, and so does one whose last name
 * has no extension, the way folders are named. Anything else names a file.
 */
function namesFolder(written: string): boolean {
  if (/[\\/]$/.test(written)) {
    return true;
  }
  // oxlint-disable-next-line studio/shown-name -- a written path can be relative with backslashes
  const name = written.split(/[\\/]/).at(-1) ?? "";
  return !/^[^.].*\.[^.]+$/.test(name);
}

/**
 * The address of a tab at a path with nothing at it, which stands there and
 * says it can't find it (`NotFound`): a folder's tab or a file's, by how the
 * path is written (`namesFolder`). `fromLink` is a path a link from outside
 * named, whose file's page is drawn only once it is found unmarked, at the
 * `place` in it the link named.
 */
export function missingPathHref(
  hostPath: string,
  written: string,
  {
    fromLink = false,
    place,
  }: { fromLink?: boolean; place?: string | undefined } = {},
): string {
  return namesFolder(written)
    ? folderHref(hostPath)
    : fileHref(hostPath, { fromLink, place });
}
