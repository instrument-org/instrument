import { readFile } from "node:fs/promises";
import path from "node:path";

import { foldText } from "@instrument-org/shared/name-match";
import { redactSecrets } from "@instrument-org/shared/secrets";

import { SAFARI_FOLDER } from "../permissions/ask-target";
import {
  APPLE_EPOCH,
  appleSeconds,
  appleSecondsThrough,
  isoWithOffset,
} from "./apple-dates";
import { parseBinaryPlist, type PlistValue } from "./binary-plist";
import {
  expandHome,
  openProtectedDatabase,
  tableColumns,
} from "./protected-database";
import { FolderRefused, ToolRefusal } from "./tool";

/**
 * Reading Safari's history, bookmarks and Reading List, read-only, from the
 * folder Safari keeps them in, which macOS protects: `History.db`, a SQLite
 * database, and `Bookmarks.plist`, a binary property list with the Reading
 * List among the bookmarks. Safari's scripting has none of them.
 *
 * Apple documents neither, so the history's columns are looked up at each
 * read. The tabs open now are in another folder, which this never reads.
 */

/** Where Safari keeps them. */
export const SAFARI_LIBRARY = `~/${SAFARI_FOLDER}`;

const refused = (folder: string) =>
  new FolderRefused(
    expandHome(folder),
    "macOS keeps Instrument out of the folder with Safari's bookmarks and history.",
  );

export interface SafariBookmark {
  /** When it was added, which older bookmarks have no record of. */
  added?: Date;
  id: string;
  kind: "bookmark";
  /** The start of the page's text, where Safari stored it. */
  preview: string;
  /** Whether it was opened from the Reading List, on a Reading List item. */
  read?: boolean;
  title: string;
  url: string;
}

export interface SafariBookmarkFolder {
  children: SafariItem[];
  id: string;
  kind: "folder";
  title: string;
}

export type SafariItem = SafariBookmark | SafariBookmarkFolder;

export interface SafariBookmarks {
  /** The Favorites bar. */
  favorites: SafariItem[];
  /** The folders and bookmarks beside it, the Bookmarks menu's as a folder. */
  others: SafariItem[];
  readingList: SafariBookmark[];
}

const asRecord = (
  value: PlistValue | undefined,
): Record<string, PlistValue> | undefined =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  !(value instanceof Date) &&
  !(value instanceof Uint8Array)
    ? value
    : undefined;

const asText = (value: PlistValue | undefined) =>
  typeof value === "string" ? value : "";

function itemIn(value: PlistValue): SafariItem | undefined {
  const node = asRecord(value);
  if (!node) {
    return undefined;
  }
  const id = asText(node.WebBookmarkUUID);
  const kind = node.WebBookmarkType;
  if (kind === "WebBookmarkTypeList") {
    return {
      children: itemsIn(node),
      id,
      kind: "folder",
      title: asText(node.Title),
    };
  }
  const url = asText(node.URLString);
  if (kind !== "WebBookmarkTypeLeaf" || url === "") {
    return undefined;
  }
  const saved = asRecord(node.ReadingList);
  const added = [node.dateAdded, saved?.DateAdded].find(
    (each) => each instanceof Date,
  );
  return {
    ...(added !== undefined && { added }),
    id,
    kind: "bookmark",
    preview: asText(node.previewText) || asText(saved?.PreviewText),
    ...(saved && { read: saved.DateLastViewed instanceof Date }),
    title: asText(asRecord(node.URIDictionary)?.title) || url,
    url,
  };
}

const itemsIn = (node: Record<string, PlistValue> | undefined): SafariItem[] =>
  Array.isArray(node?.Children)
    ? node.Children.flatMap((child) => itemIn(child) ?? [])
    : [];

/**
 * The bookmarks in a `Bookmarks.plist`'s bytes. Throws where they aren't one.
 */
export function parseSafariBookmarks(bytes: Uint8Array): SafariBookmarks {
  const root = asRecord(parseBinaryPlist(bytes));
  if (!Array.isArray(root?.Children)) {
    throw new Error("Not Safari's bookmarks");
  }
  const found: SafariBookmarks = { favorites: [], others: [], readingList: [] };
  for (const item of itemsIn(root)) {
    if (item.kind === "folder" && item.title === "BookmarksBar") {
      found.favorites = item.children;
    } else if (item.kind === "folder" && item.title === "BookmarksMenu") {
      if (item.children.length > 0) {
        found.others.push({ ...item, title: "Bookmarks Menu" });
      }
    } else if (
      item.kind === "folder" &&
      item.title === "com.apple.ReadingList"
    ) {
      found.readingList = item.children.filter(
        (each) => each.kind === "bookmark",
      );
    } else {
      found.others.push(item);
    }
  }
  return found;
}

/** The bookmarks in the folder Safari keeps them in. Throws the read's own error where there is no file of them or macOS refuses it. */
export async function readSafariBookmarks(
  folder: string,
): Promise<SafariBookmarks> {
  const bytes = await readFile(
    path.join(expandHome(folder), "Bookmarks.plist"),
  );
  return parseSafariBookmarks(bytes);
}

export interface BookmarkSearch {
  folder?: string;
  in?: "bookmarks" | "reading_list";
  words?: string;
}

export interface FoundBookmark {
  added: null | string;
  /** The folders it is in, outermost first, as `Favorites / Recipes`; null for one in none. */
  folder: null | string;
  /** Only on a Reading List item. */
  read?: boolean;
  title: string;
  url: string;
}

const wordsIn = (text: string) => foldText(text).split(/\s+/).filter(Boolean);

/** An address as a person reads it, `%C3%A9` as `é`, to look for words in. */
function readable(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/** The bookmarks and Reading List items that match, each in Safari's order. */
export async function findBookmarks(
  library: string,
  search: BookmarkSearch,
): Promise<FoundBookmark[]> {
  let bookmarks: SafariBookmarks;
  try {
    bookmarks = await readSafariBookmarks(library);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : "";
    if (code === "ENOENT") {
      throw new ToolRefusal("Safari has no bookmarks on this Mac.");
    }
    if (code === "EPERM" || code === "EACCES") {
      throw refused(library);
    }
    throw new ToolRefusal(
      "this version of Safari stores its bookmarks in a way Instrument can't read yet. Tell the person; they are still in Safari.",
    );
  }
  const listed = (
    items: SafariItem[],
    folder: null | string,
  ): (FoundBookmark & { preview: string })[] =>
    items.flatMap((item) =>
      item.kind === "folder"
        ? listed(
            item.children,
            folder === null ? item.title : `${folder} / ${item.title}`,
          )
        : [
            {
              added:
                item.added === undefined ? null : isoWithOffset(item.added),
              folder,
              preview: item.preview,
              ...(item.read !== undefined && { read: item.read }),
              title: item.title,
              url: item.url,
            },
          ],
    );
  const all = [
    ...(search.in === "reading_list"
      ? []
      : [
          ...listed(bookmarks.favorites, "Favorites"),
          ...listed(bookmarks.others, null),
        ]),
    ...(search.in === "bookmarks"
      ? []
      : listed(bookmarks.readingList, "Reading List")),
  ];
  const words = wordsIn(search.words ?? "");
  const folder = foldText(search.folder ?? "");
  return all
    .filter((each) => {
      const text = foldText(
        `${each.title} ${readable(each.url)} ${each.preview}`,
      );
      return (
        words.every((word) => text.includes(word)) &&
        foldText(each.folder ?? "").includes(folder)
      );
    })
    .map(({ preview: _, ...found }) => found);
}

export interface HistorySearch {
  from?: string;
  site?: string;
  to?: string;
  words?: string;
}

export interface VisitedPage {
  last_visit: string;
  title: null | string;
  url: string;
  /** How many times it was opened in the dates asked for. */
  visits: number;
}

/** What the whole history covers, so an answer can say what it is an answer about. */
export interface HistoryCoverage {
  newest: null | string;
  oldest: null | string;
}

const HISTORY_COLUMNS = {
  history_items: ["id", "url"],
  history_visits: ["history_item", "title", "visit_time"],
};

const isoAt = (seconds: number) =>
  isoWithOffset(new Date((seconds + APPLE_EPOCH) * 1000));

/** What a sign-in or a signed link names the part of its address that lets someone in. */
const SIGN_IN_PARAMETER =
  /(?:^|[_-])(?:assertion|auth|code|jwt|key|nonce|otp|secret|session|sig|signature|state|ticket|token)$/i;

/**
 * An address without the codes signing in leaves in it: a history has the
 * address of every page a sign-in went through. Any other is left as it is.
 */
function withoutSignInCodes(url: string): string {
  if (!/[?#]/.test(url) || !URL.canParse(url)) {
    return url;
  }
  const address = new URL(url);
  const codes = [...address.searchParams].filter(
    ([name, value]) => value.length >= 16 && SIGN_IN_PARAMETER.test(name),
  );
  for (const [name] of codes) {
    address.searchParams.delete(name);
  }
  // A heading's own name is words; a code has digits in it.
  const hasCode = /^#(?=.*\d)\S{20,}$/.test(address.hash);
  if (hasCode) {
    address.hash = "";
  }
  return codes.length > 0 || hasCode
    ? redactSecrets(address.href)
    : redactSecrets(url);
}

/** `https://www.Example.com/a` or `example.com` as the host to compare, without `www.`. */
function siteHost(site: string): string {
  const text = site.trim().toLowerCase();
  let host = text;
  try {
    host = new URL(text.includes("://") ? text : `https://${text}`).hostname;
  } catch {
    // Compared as it was written.
  }
  return host.replace(/^www\./, "");
}

/** The pages visited that match, last visited first, and how far back the history goes. */
export function searchHistory(
  library: string,
  search: HistorySearch,
): { coverage: HistoryCoverage; notes: string[]; pages: VisitedPage[] } {
  const from =
    search.from === undefined ? -Infinity : appleSeconds(search.from, "from");
  const to =
    search.to === undefined ? Infinity : appleSecondsThrough(search.to, "to");
  const database = openProtectedDatabase(path.join(library, "History.db"), {
    app: "Safari",
    missing: "Safari has no history on this Mac.",
    name: "Safari's history",
    refused: () => refused(library),
    // Always there, so a history whose own tables are missing isn't taken for one macOS refuses.
    table: "sqlite_master",
  });
  try {
    const visitColumns = tableColumns(database, "history_visits");
    for (const [table, needed] of Object.entries(HISTORY_COLUMNS)) {
      const columns = tableColumns(database, table);
      if (!needed.every((column) => columns.has(column))) {
        throw new ToolRefusal(
          "this version of Safari stores its history in a way Instrument can't read yet. Tell the person; it is still in Safari's History menu.",
        );
      }
    }
    const reach = database
      .prepare(
        "SELECT min(visit_time) AS oldest, max(visit_time) AS newest FROM history_visits",
      )
      .get();
    const rows = database
      .prepare(
        `SELECT item.id AS id, item.url AS url, visit.title AS title, visit.visit_time AS at
        FROM history_visits AS visit
        JOIN history_items AS item ON item.id = visit.history_item
        WHERE visit.visit_time >= ? AND visit.visit_time < ?
        ${
          // A page with no title that sent the person on to another isn't one they saw.
          visitColumns.has("redirect_destination")
            ? "AND (visit.redirect_destination IS NULL OR visit.title <> '')"
            : ""
        }
        ORDER BY visit.visit_time DESC`,
      )
      .all(Math.max(from, -1e12), Math.min(to, 1e12));
    const pages = new Map<unknown, VisitedPage>();
    for (const row of rows) {
      const title =
        typeof row.title === "string" && row.title.trim() !== ""
          ? row.title
          : null;
      const known = pages.get(row.id);
      if (known === undefined) {
        pages.set(row.id, {
          last_visit: isoAt(Number(row.at)),
          title,
          url: withoutSignInCodes(String(row.url)),
          visits: 1,
        });
      } else {
        known.visits += 1;
        known.title ??= title;
      }
    }
    const words = wordsIn(search.words ?? "");
    const site = search.site === undefined ? "" : siteHost(search.site);
    const { newest, oldest } = reach ?? {};
    return {
      coverage: {
        newest: typeof newest === "number" ? isoAt(newest) : null,
        oldest: typeof oldest === "number" ? isoAt(oldest) : null,
      },
      notes:
        search.from !== undefined && typeof oldest === "number" && from < oldest
          ? [
              `Safari's history on this Mac only goes back to ${isoAt(oldest)}, so anything before that isn't in this answer.`,
            ]
          : [],
      pages: [...pages.values()].filter((page) => {
        const text = foldText(`${page.title ?? ""} ${readable(page.url)}`);
        const host = siteHost(page.url);
        return (
          words.every((word) => text.includes(word)) &&
          (site === "" || host === site || host.endsWith(`.${site}`))
        );
      }),
    };
  } finally {
    database.close();
  }
}
