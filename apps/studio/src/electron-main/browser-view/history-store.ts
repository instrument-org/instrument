import {
  hostnameOf,
  readStartPages,
  type StartNaming,
} from "./history-start-pages";

import { logger } from "@/electron-main/lib/electron-logger";
import { keepsHistory } from "@/electron-main/stores/workspace/preferences";
import { workspaceBrowserDir } from "@/electron-main/lib/get-workspace-folder";
import { foldText } from "@/shared/name-match";
import { parentSegmentFromPath, shownName } from "@instrument-org/shared";
import { type HistoryAction } from "@instrument-org/workspace/actions";
import { EventPublisher } from "@orpc/server";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLOutputValue } from "node:sqlite";

/**
 * The person's history in the app: the in-app browser's pages, and the files
 * they opened.
 *
 * Pages are modeled on Chromium's `urls` and `visits`
 * tables: one row per address, carrying what the address is called and the
 * counts the address field ranks by, and one row per time a tab committed it.
 *
 * Every count and the `hidden` flag on a `urls` row are derived from its
 * visits (`refresh`), so a visit hidden after the fact (a page that turned
 * out to be a client redirect) or removed (clearing) leaves the row saying
 * what its remaining visits say. Only the person's own visible visits count:
 * an agent's visits keep the row's title and icon fresh, which chats and the
 * inbox draw, and never put it on a history surface. The person's server
 * redirect hops count toward the address field alone.
 */

/** Who moved the tab. */
export type HistoryActor = "agent" | "user";

/**
 * How the visit came about, the core of Chromium's page transition: `typed`
 * from the address field or a bookmark, `back_forward` a step through the
 * tab's own history, `app_home` a service's own site opened from its app in
 * Instrument (its page, or its row on the Apps page), `link` everything else
 * a page or the app did.
 */
export type HistoryTransition = "app_home" | "back_forward" | "link" | "typed";

/**
 * Why a visit is kept out of history, or null when it is not: `redirect` a
 * page another replaced in its tab before the person moved on (a client
 * redirect), `server-redirect` an address the server sent the tab on from
 * before anything committed, `error` a page the server answered with an
 * error status or that failed to load, `sign-in` a page the app's own sign-in
 * flow went through. A `server-redirect` visit still counts toward what the
 * address field completes to (`COMPLETES`), and goes with the visit it led
 * to, which has the same time.
 */
export type HiddenBy = "error" | "redirect" | "server-redirect" | "sign-in";

/**
 * How a file was opened: `tab` shown in one of the app's own tabs, by any way
 * in (a folder, a link in a reply, the Finder handing it over); `external`
 * handed to another app from here.
 */
export type FileOpenVia = "external" | "tab";

/** A file the person opened, as the recents read it. */
export interface OpenedFile {
  /** When they last opened it, in epoch ms. */
  at: number;
  openCount: number;
  /** The host path, as it was when last opened or since moved by the app. */
  path: string;
}

/** A page as the history surfaces draw it. */
export interface HistoryPage {
  /** When the person last visited it visibly, in epoch ms. */
  at: number;
  favicon?: string;
  title: string;
  typedCount: number;
  url: string;
  visitCount: number;
}

/** A page visited, by the person or an agent: how many times and when last, in epoch ms. */
interface VisitedPage {
  actor: HistoryActor;
  at: number;
  count: number;
  url: string;
}

/** A page the person visited visibly, as `chrome.history` reads one. */
export interface PersonPage {
  id: number;
  /** When they last visited it visibly, in epoch ms. */
  lastVisit: number;
  title: string;
  typedCount: number;
  url: string;
  visitCount: number;
}

/** One of the person's visible visits to a page, as `chrome.history` reads one. */
export interface PersonVisit {
  at: number;
  /** The visit the tab was on when this one came, when that one is visible too. */
  fromVisit?: number;
  id: number;
  /**
   * For a step back or forward, how the address was reached the last time
   * before that was not a step, when history still has that visit.
   */
  steppedFrom?: HistoryTransition;
  transition: HistoryTransition;
  urlId: number;
}

/**
 * Pages taken off the person's history: all of it, or the addresses left
 * with no visible visit.
 */
export interface PagesRemoved {
  allHistory: boolean;
  urls: readonly string[];
}

export interface NewVisit {
  actor: HistoryActor;
  at: number;
  /** The visit the tab was on when this one came, Chromium's `from_visit`. */
  fromVisit?: number;
  hiddenBy?: HiddenBy;
  /** Whether this visit replaced the one before it in its tab. */
  isClientRedirect?: boolean;
  /** The HTTP status the page was answered with, for a page loaded over HTTP. */
  status?: number;
  transition: HistoryTransition;
  url: string;
}

/** How long ago a page still counts as lately visited for the address field, Chromium's rule. */
const SIGNIFICANT_RECENCY_MS = 3 * 24 * 60 * 60 * 1000;
/** How many visible visits make a page significant without being typed, Chromium's rule. */
const SIGNIFICANT_VISITS = 4;
/** How far back the address field counts visits, as Chromium expires visits after 90 days. */
const COMPLETION_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

const SCHEMA_VERSION = 2;

/** How often a kept icon's picture is taken again from a page naming it, so one changed at the same address shows. */
const ICON_REFRESH_MS = 24 * 60 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS urls (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  favicon TEXT,
  visit_count INTEGER NOT NULL DEFAULT 0,
  typed_count INTEGER NOT NULL DEFAULT 0,
  last_visit INTEGER,
  hidden INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE IF NOT EXISTS visits (
  -- AUTOINCREMENT: an open tab holds its visit's id through a clear, so a
  -- cleared id must never be handed to a later visit.
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url_id INTEGER NOT NULL REFERENCES urls(id),
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  transition TEXT NOT NULL,
  client_redirect INTEGER NOT NULL DEFAULT 0,
  from_visit INTEGER,
  status INTEGER,
  hidden_by TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS visits_url ON visits(url_id);
CREATE INDEX IF NOT EXISTS visits_at ON visits(at);
CREATE INDEX IF NOT EXISTS urls_last_visit ON urls(last_visit);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  open_count INTEGER NOT NULL DEFAULT 0,
  last_open INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS file_opens (
  id INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES files(id),
  at INTEGER NOT NULL,
  via TEXT NOT NULL,
  -- The app an external open handed the file to, by its name, when known.
  app TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS file_opens_file ON file_opens(file_id);
CREATE INDEX IF NOT EXISTS file_opens_at ON file_opens(at);
CREATE INDEX IF NOT EXISTS files_last_open ON files(last_open);
-- Titles asked of pages a person's sent message linked to, which no tab has
-- opened; kept here so clearing history clears them too.
CREATE TABLE IF NOT EXISTS fetched_titles (
  url TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
-- Sites the person took off the start's Frequently visited, by the host the
-- start names them by; kept here so clearing history brings them back.
CREATE TABLE IF NOT EXISTS frequent_hidden (
  host TEXT PRIMARY KEY,
  at INTEGER NOT NULL
) STRICT;
-- The pictures of icons pages named, by the icon's address, as Chromium's
-- favicon_bitmaps: a page's row names its icon (urls.favicon), and this is
-- what it looked like, so a page not open draws its own icon at once and
-- offline. Only an icon some row names is kept, and one none names goes.
CREATE TABLE IF NOT EXISTS icons (
  url TEXT PRIMARY KEY,
  bytes BLOB NOT NULL,
  type TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
`;

/** A visit that counts toward history: the person's own, and not hidden. */
const VISIBLE = "actor = 'user' AND hidden_by IS NULL";
/** A visit that counts toward the address field: a visible one, or a server redirect the person's navigation went through. */
const COMPLETES =
  "actor = 'user' AND (hidden_by IS NULL OR hidden_by = 'server-redirect')";
/** The person's server redirect hops that went with a visit at a time `SELECT at` names. */
const HOPS_AT = "actor = 'user' AND hidden_by = 'server-redirect' AND at IN";

/** Sets a row's counts and `hidden` from its visits; `?` is the row's id, or every row when it matches all. */
const REFRESH = `
UPDATE urls SET
  visit_count = (SELECT count(*) FROM visits WHERE url_id = urls.id AND ${VISIBLE}),
  typed_count = (SELECT count(*) FROM visits WHERE url_id = urls.id AND ${COMPLETES} AND transition = 'typed'),
  last_visit = (SELECT max(at) FROM visits WHERE url_id = urls.id AND ${COMPLETES}),
  hidden = NOT EXISTS (SELECT 1 FROM visits WHERE url_id = urls.id AND ${VISIBLE})
`;

export type HistoryStore = ReturnType<typeof createHistoryStore>;

const TRANSITIONS: readonly HistoryTransition[] = [
  "app_home",
  "back_forward",
  "link",
  "typed",
];

function transitionOf(value: SQLOutputValue | undefined): HistoryTransition {
  return TRANSITIONS.find((transition) => transition === value) ?? "link";
}

function pageOf(row: Record<string, SQLOutputValue>): HistoryPage {
  return {
    at: Number(row.last_visit),
    ...(typeof row.favicon === "string" ? { favicon: row.favicon } : {}),
    title: String(row.title),
    typedCount: Number(row.typed_count),
    url: String(row.url),
    visitCount: Number(row.visit_count),
  };
}

function personPageOf(row: Record<string, SQLOutputValue>): PersonPage {
  return {
    id: Number(row.id),
    lastVisit: Number(row.last_visit),
    title: String(row.title),
    typedCount: Number(row.typed_count),
    url: String(row.url),
    visitCount: Number(row.visit_count),
  };
}

/**
 * A write to the pages: the addresses whose row, visits or fetched title it
 * changed, or no `urls` when it may have changed any of them.
 */
export interface PagesChange {
  urls?: readonly string[];
}

/**
 * Whether a change to the pages can move what `titleOf(url)` answers, which
 * takes an address with or without its closing slash as the same page.
 */
export function touchesPage(change: PagesChange, url: string): boolean {
  const page = withoutClosingSlash(url);
  return (
    change.urls === undefined ||
    change.urls.some((each) => withoutClosingSlash(each) === page)
  );
}

function withoutClosingSlash(url: string) {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

/**
 * The store over one database file, or `:memory:` for tests. Every write
 * tells `changes` so live readers read again: `pages` for the browser's
 * pages and their titles, `files` for the files opened. Two more say what
 * happened to the person's history: `visited` for each of their visible
 * visits, `removed` for pages a removal or a clear took off it.
 *
 * `pinnedUrls` are the addresses the person bookmarked. As Chromium pins a
 * bookmarked address, a removal or a clear takes their visits and leaves
 * their row, which has no visits then and so shows on no history surface,
 * so a bookmark keeps the icon its page named.
 */
export function createHistoryStore(
  file: string,
  { pinnedUrls = () => [] }: { pinnedUrls?: () => readonly string[] } = {},
) {
  if (file !== ":memory:") {
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }
  const database = new DatabaseSync(file);
  database.exec(
    "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;",
  );
  const version = database.prepare("PRAGMA user_version").get()?.user_version;
  if (version !== SCHEMA_VERSION) {
    // History is not migrated: a file of another version starts over.
    database.exec(
      "DROP TABLE IF EXISTS visits; DROP TABLE IF EXISTS urls; DROP TABLE IF EXISTS file_opens; DROP TABLE IF EXISTS files;",
    );
    database.exec(`PRAGMA user_version = ${SCHEMA_VERSION.toString()}`);
  }
  database.exec(SCHEMA);
  // A column added within a version, since a new version starts history
  // over: a file made before it gets it here.
  const openColumns = database
    .prepare("PRAGMA table_info(file_opens)")
    .all()
    .map((column) => String(column.name));
  if (!openColumns.includes("app")) {
    database.exec("ALTER TABLE file_opens ADD COLUMN app TEXT");
  }

  const changes = new EventPublisher<{
    files: null;
    pages: PagesChange;
    removed: PagesRemoved;
    visited: { url: string };
  }>();
  const filesChanged = () => {
    changes.publish("files", null);
  };
  // `visitedPages` as last read, until a page changes.
  let visited: readonly VisitedPage[] | undefined;
  const pagesChanged = (urls?: readonly string[]) => {
    visited = undefined;
    changes.publish("pages", urls === undefined ? {} : { urls });
  };

  const statements = {
    addUrl: database.prepare(
      "INSERT INTO urls (url) VALUES (?) ON CONFLICT(url) DO NOTHING",
    ),
    addVisit: database.prepare(
      "INSERT INTO visits (url_id, at, actor, transition, client_redirect, from_visit, status, hidden_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ),
    refreshOne: database.prepare(`${REFRESH} WHERE id = ?`),
    urlId: database.prepare("SELECT id FROM urls WHERE url = ?"),
    urlOfVisit: database.prepare(
      "SELECT urls.id AS id, urls.url AS url FROM visits JOIN urls ON urls.id = visits.url_id WHERE visits.id = ?",
    ),
  };

  /**
   * Takes the rows a removal left with no visits, but for a bookmarked
   * address's (`pinnedUrls`), and the icons no row names any more; `id`
   * limits it to one row.
   */
  const dropUnvisited = (id?: number) => {
    database
      .prepare(
        `DELETE FROM urls WHERE ${id === undefined ? "" : "id = ? AND "}id NOT IN (SELECT DISTINCT url_id FROM visits) AND url NOT IN (SELECT value FROM json_each(?))`,
      )
      .run(...(id === undefined ? [] : [id]), JSON.stringify(pinnedUrls()));
    database.exec(
      "DELETE FROM icons WHERE url NOT IN (SELECT favicon FROM urls WHERE favicon IS NOT NULL)",
    );
  };

  /**
   * Leaves none of the bytes of what was just removed in the file or its
   * write-ahead log: deleting a row zeroes it (`secure_delete`), and this
   * empties the log, which has the row as it was. With `everything`, the file
   * is made anew first, without the pages a build that didn't zero left.
   */
  const wipeRemoved = ({ everything = false } = {}) => {
    try {
      if (everything) {
        database.exec("VACUUM");
      }
      database.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } catch (error) {
      logger.warn("Could not wipe removed history from its file", error);
    }
  };

  const urlIdOf = (url: string): number => {
    statements.addUrl.run(url);
    const row = statements.urlId.get(url);
    return Number(row?.id);
  };
  const refresh = (urlId: number) => {
    statements.refreshOne.run(urlId);
  };
  const urlOfVisit = (
    visitId: number,
  ): undefined | { id: number; url: string } => {
    const row = statements.urlOfVisit.get(visitId);
    return row === undefined
      ? undefined
      : { id: Number(row.id), url: String(row.url) };
  };

  /** Which of these addresses still have a visible visit. */
  const visibleAmong = (urls: readonly string[]): Set<string> =>
    new Set(
      database
        .prepare(
          "SELECT url FROM urls WHERE hidden = 0 AND url IN (SELECT value FROM json_each(?))",
        )
        .all(JSON.stringify(urls))
        .map((row) => String(row.url)),
    );
  /** The addresses with a visible visit from `since` to before `before`. */
  const visibleBetween = (since: number, before: number): string[] =>
    database
      .prepare(
        `SELECT DISTINCT urls.url AS url FROM visits JOIN urls ON urls.id = visits.url_id WHERE ${VISIBLE} AND visits.at >= ? AND visits.at < ?`,
      )
      .all(since, before)
      .map((row) => String(row.url));
  /** Tells `removed` of those of `had`, addresses visible before a removal, that no longer are. */
  const tellRemoved = (had: readonly string[], allHistory = false) => {
    const left = visibleAmong(had);
    const urls = had.filter((url) => !left.has(url));
    if (allHistory || urls.length > 0) {
      changes.publish("removed", { allHistory, urls });
    }
  };

  const pagesWhere = (
    where: string,
    parameters: (number | string)[],
    limit: number,
  ) =>
    database
      .prepare(
        `SELECT url, title, favicon, last_visit, visit_count, typed_count FROM urls WHERE ${where} ORDER BY last_visit DESC LIMIT ?`,
      )
      .all(...parameters, limit)
      .map(pageOf);

  return {
    /**
     * The person opened a file. Kept by its host path; the row lasts while
     * the file is gone, so a file put back is the same recent again.
     */
    addFileOpen({
      app,
      at,
      path: filePath,
      via,
    }: {
      /** The app an external open handed it to, by its name. */
      app?: string;
      at: number;
      path: string;
      via: FileOpenVia;
    }) {
      database
        .prepare(
          "INSERT INTO files (path, open_count, last_open) VALUES (?, 1, ?) ON CONFLICT(path) DO UPDATE SET open_count = open_count + 1, last_open = max(last_open, excluded.last_open)",
        )
        .run(filePath, at);
      database
        .prepare(
          "INSERT INTO file_opens (file_id, at, via, app) SELECT id, ?, ?, ? FROM files WHERE path = ?",
        )
        .run(at, via, app ?? null, filePath);
      filesChanged();
    },

    /** A visit committed in a tab; answers its id. */
    addVisit(visit: NewVisit): number {
      const urlId = urlIdOf(visit.url);
      const result = statements.addVisit.run(
        urlId,
        visit.at,
        visit.actor,
        visit.transition,
        visit.isClientRedirect ? 1 : 0,
        visit.fromVisit ?? null,
        visit.status ?? null,
        visit.hiddenBy ?? null,
      );
      refresh(urlId);
      pagesChanged([visit.url]);
      if (visit.actor === "user" && visit.hiddenBy === undefined) {
        changes.publish("visited", { url: visit.url });
      }
      return Number(result.lastInsertRowid);
    },

    changes,

    /**
     * Removes every visit, the person's and an agent's, at or after `since`
     * and before `before` (all of them without either), and every address
     * left with none. Answers how many visits went.
     */
    clear(since?: number, before?: number): { removed: number } {
      const from = since ?? Number.MIN_SAFE_INTEGER;
      const to = before ?? Number.MAX_SAFE_INTEGER;
      const allHistory = since === undefined && before === undefined;
      const had = allHistory ? [] : visibleBetween(from, to);
      const removed = Number(
        database
          .prepare("DELETE FROM visits WHERE at >= ? AND at < ?")
          .run(from, to).changes,
      );
      database.exec(
        "UPDATE visits SET from_visit = NULL WHERE from_visit IS NOT NULL AND from_visit NOT IN (SELECT id FROM visits)",
      );
      dropUnvisited();
      database
        .prepare("DELETE FROM fetched_titles WHERE at >= ? AND at < ?")
        .run(from, to);
      database
        .prepare("DELETE FROM frequent_hidden WHERE at >= ? AND at < ?")
        .run(from, to);
      database.exec(REFRESH);
      wipeRemoved({ everything: allHistory });
      pagesChanged();
      tellRemoved(had, allHistory);
      return { removed };
    },

    /**
     * Removes every file open at or after `since` (all of them without it),
     * and every file left with none, so the recents and the activity list
     * lose them alike. Answers how many opens went.
     */
    clearFileOpens(since?: number): { removed: number } {
      const removed = Number(
        database
          .prepare("DELETE FROM file_opens WHERE at >= ?")
          .run(since ?? Number.MIN_SAFE_INTEGER).changes,
      );
      database.exec(
        "DELETE FROM files WHERE id NOT IN (SELECT DISTINCT file_id FROM file_opens)",
      );
      database.exec(
        "UPDATE files SET open_count = (SELECT count(*) FROM file_opens WHERE file_id = files.id), last_open = (SELECT max(at) FROM file_opens WHERE file_id = files.id)",
      );
      wipeRemoved({ everything: since === undefined });
      filesChanged();
      return { removed };
    },

    close() {
      database.close();
    },

    /**
     * Takes openings out of the activity readers' history: each page's
     * visits by the person, or each file's opens of the kind given, from
     * `since` to `at`, both included, which is the one Activity showed and
     * the repeats it stood for. An address or a file left with none goes,
     * as clearing takes it.
     */
    removeOpenings(
      openings: readonly (
        | { at: number; kind: "page"; since: number; url: string }
        | {
            /** The app an open-with went to, which tells it from another app's open. */
            app?: string;
            at: number;
            kind: "file" | "open-with";
            path: string;
            since: number;
          }
      )[],
    ): { removed: number } {
      const visit = database.prepare(
        `DELETE FROM visits WHERE ${VISIBLE} AND at BETWEEN ? AND ? AND url_id = (SELECT id FROM urls WHERE url = ?)`,
      );
      const hops = database.prepare(
        `DELETE FROM visits WHERE ${HOPS_AT} (SELECT at FROM visits WHERE ${VISIBLE} AND at BETWEEN ? AND ? AND url_id = (SELECT id FROM urls WHERE url = ?))`,
      );
      const open = database.prepare(
        "DELETE FROM file_opens WHERE at BETWEEN ? AND ? AND (via = 'external') = ? AND (? = 0 OR coalesce(app, '') = ?) AND file_id = (SELECT id FROM files WHERE path = ?)",
      );
      let removed = 0;
      let pages = false;
      let files = false;
      const had = [
        ...visibleAmong(
          openings.flatMap((opening) =>
            opening.kind === "page" ? [opening.url] : [],
          ),
        ),
      ];
      for (const opening of openings) {
        if (opening.kind === "page") {
          pages = true;
          hops.run(opening.since, opening.at, opening.url);
          removed += Number(
            visit.run(opening.since, opening.at, opening.url).changes,
          );
        } else {
          files = true;
          removed += Number(
            open.run(
              opening.since,
              opening.at,
              opening.kind === "open-with" ? 1 : 0,
              opening.kind === "open-with" ? 1 : 0,
              opening.app ?? "",
              opening.path,
            ).changes,
          );
        }
      }
      if (pages) {
        database.exec(
          "UPDATE visits SET from_visit = NULL WHERE from_visit IS NOT NULL AND from_visit NOT IN (SELECT id FROM visits)",
        );
        dropUnvisited();
        database.exec(REFRESH);
        pagesChanged();
        tellRemoved(had);
      }
      if (files) {
        database.exec(
          "DELETE FROM files WHERE id NOT IN (SELECT DISTINCT file_id FROM file_opens)",
        );
        database.exec(
          "UPDATE files SET open_count = (SELECT count(*) FROM file_opens WHERE file_id = files.id), last_open = (SELECT max(at) FROM file_opens WHERE file_id = files.id)",
        );
        filesChanged();
      }
      wipeRemoved();
      return { removed };
    },

    /**
     * Hides a visit after the fact: a page its tab replaced before the person
     * moved on, or one whose load failed, with the server redirects that led
     * there. A visit hidden already keeps its first reason, unless that was
     * being a server redirect.
     */
    hideVisit(visitId: number, hiddenBy: HiddenBy) {
      const page = urlOfVisit(visitId);
      if (page === undefined) {
        return;
      }
      database
        .prepare(
          "UPDATE visits SET hidden_by = ? WHERE id = ? AND (hidden_by IS NULL OR hidden_by = 'server-redirect')",
        )
        .run(hiddenBy, visitId);
      refresh(page.id);
      pagesChanged([page.url]);
    },

    /**
     * What the app moved or renamed, in the order it did: the file at each
     * `from`, or every file under the folder there, keeps its history at its
     * new path. A row already at the new path gives way to the one that moved
     * there. Answers how many rows moved.
     */
    moveFiles(moves: readonly { from: string; to: string }[]): number {
      // Everything under a folder sorts between its path with a separator and
      // with the character after one, which the paths' index finds.
      const held = database.prepare(
        "SELECT id, path FROM files WHERE path = ? OR (path > ? AND path < ?)",
      );
      const afterSeparator = String.fromCodePoint(
        (path.sep.codePointAt(0) ?? 0) + 1,
      );
      const evict = database.prepare(
        "DELETE FROM file_opens WHERE file_id IN (SELECT id FROM files WHERE path = ?)",
      );
      const evictFile = database.prepare("DELETE FROM files WHERE path = ?");
      const update = database.prepare("UPDATE files SET path = ? WHERE id = ?");
      let moved = 0;
      database.exec("BEGIN");
      try {
        for (const { from, to } of moves) {
          for (const row of held.all(
            from,
            `${from}${path.sep}`,
            `${from}${afterSeparator}`,
          )) {
            const at = `${to}${String(row.path).slice(from.length)}`;
            evict.run(at);
            evictFile.run(at);
            update.run(at, Number(row.id));
            moved += 1;
          }
        }
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
      if (moved > 0) {
        filesChanged();
      }
      return moved;
    },

    /**
     * The files opened whose name and folder have every one of `words` in
     * them between the two, most recently opened first.
     */
    openedFilesMatching(words: readonly string[], limit: number): OpenedFile[] {
      const each = words.map(foldText);
      const found: OpenedFile[] = [];
      for (const row of database
        .prepare(
          "SELECT path, last_open, open_count FROM files ORDER BY last_open DESC",
        )
        .iterate()) {
        const opened = String(row.path);
        const named = foldText(
          `${parentSegmentFromPath(opened) ?? ""}/${shownName(opened)}`,
        );
        if (each.every((word) => named.includes(word))) {
          found.push({
            at: Number(row.last_open),
            openCount: Number(row.open_count),
            path: opened,
          });
          if (found.length === limit) {
            break;
          }
        }
      }
      return found;
    },

    /** The files the person opened, most recently opened first. */
    openedFiles(limit: number): OpenedFile[] {
      return database
        .prepare(
          "SELECT path, last_open, open_count FROM files ORDER BY last_open DESC LIMIT ?",
        )
        .all(limit)
        .map((row) => ({
          at: Number(row.last_open),
          openCount: Number(row.open_count),
          path: String(row.path),
        }));
    },

    /**
     * What the person did that history keeps, as the activity readers take
     * it: their visible visits and the files they opened, from `since` to
     * `until`, both included, newest first, at most `limit`. A page goes by
     * the title it has now and a file by the path it is at now.
     */
    personHistory({
      limit,
      since,
      until,
    }: {
      limit: number;
      since: number;
      until: number;
    }): HistoryAction[] {
      return database
        .prepare(
          `SELECT * FROM (
            SELECT visits.at AS at, 'page' AS kind, visits.id AS id, urls.url AS url, urls.title AS title, NULL AS path, NULL AS app
              FROM visits JOIN urls ON urls.id = visits.url_id
              WHERE ${VISIBLE} AND visits.at BETWEEN ? AND ?
            UNION ALL
            SELECT file_opens.at, CASE file_opens.via WHEN 'external' THEN 'open-with' ELSE 'file' END, file_opens.id, NULL, NULL, files.path, file_opens.app
              FROM file_opens JOIN files ON files.id = file_opens.file_id
              WHERE file_opens.at BETWEEN ? AND ?
          ) ORDER BY at DESC, kind DESC, id DESC LIMIT ?`,
        )
        .all(since, until, since, until, limit)
        .map((row): HistoryAction => {
          const at = new Date(Number(row.at)).toISOString();
          if (row.kind === "page") {
            const title = String(row.title);
            return {
              at,
              kind: "page",
              ...(title ? { title } : {}),
              url: String(row.url),
            };
          }
          const filePath = String(row.path);
          if (row.kind === "file") {
            return { at, kind: "file", path: filePath };
          }
          return {
            ...(typeof row.app === "string" ? { app: row.app } : {}),
            at,
            kind: "open-with",
            path: filePath,
          };
        });
    },

    /**
     * Every page visited and not hidden, the person's and an agent's apart:
     * how many times each visited it and when last, in epoch ms. Read again
     * only once a page has changed.
     */
    visitedPages(): readonly VisitedPage[] {
      visited ??= database
        .prepare(
          "SELECT urls.url AS url, visits.actor AS actor, count(*) AS count, max(visits.at) AS at FROM visits JOIN urls ON urls.id = visits.url_id WHERE visits.hidden_by IS NULL GROUP BY urls.id, visits.actor",
        )
        .all()
        .map((row) => ({
          actor: row.actor === "agent" ? "agent" : "user",
          at: Number(row.at),
          count: Number(row.count),
          url: String(row.url),
        }));
      return visited;
    },

    /**
     * Each page the person visited since `since` (epoch ms), once per day
     * on this computer's clock that they did, with the last visit that day.
     * A visit opened from an app's page in Instrument (`app_home`) is a
     * look rather than use, so it isn't one unless `countsAppHome`.
     */
    personVisitDays(
      since: number,
      { countsAppHome = false }: { countsAppHome?: boolean } = {},
    ): { at: number; url: string }[] {
      return database
        .prepare(
          `SELECT urls.url AS url, max(visits.at) AS at FROM visits JOIN urls ON urls.id = visits.url_id
            WHERE ${VISIBLE} ${countsAppHome ? "" : "AND visits.transition != 'app_home'"} AND visits.at >= ?
            GROUP BY urls.id, date(visits.at / 1000, 'unixepoch', 'localtime')`,
        )
        .all(since)
        .map((row) => ({ at: Number(row.at), url: String(row.url) }));
    },

    /** The start page's host-limited recents and frequently visited sites, named by `naming`. */
    startPages(
      excludedUrls: readonly string[],
      now: number,
      appSites: readonly string[] = [],
      naming?: StartNaming,
    ) {
      return readStartPages(database, excludedUrls, now, appSites, naming);
    },

    /**
     * The person's visible visits to a page, oldest first. A step back or
     * forward carries how the address was reached before, which the step
     * itself does not say.
     */
    personVisits(url: string): PersonVisit[] {
      return database
        .prepare(
          `SELECT visits.id AS id, visits.url_id AS url_id, visits.at AS at, visits.transition AS transition,
            (SELECT referrer.id FROM visits AS referrer
              WHERE referrer.id = visits.from_visit AND referrer.actor = 'user' AND referrer.hidden_by IS NULL) AS from_visit,
            CASE WHEN visits.transition = 'back_forward' THEN
              (SELECT earlier.transition FROM visits AS earlier
                WHERE earlier.url_id = visits.url_id AND earlier.id < visits.id AND earlier.transition != 'back_forward'
                ORDER BY earlier.id DESC LIMIT 1)
            END AS stepped_from
          FROM visits JOIN urls ON urls.id = visits.url_id
          WHERE urls.url = ? AND ${VISIBLE}
          ORDER BY visits.at, visits.id`,
        )
        .all(url)
        .map(
          (row): PersonVisit => ({
            at: Number(row.at),
            ...(row.from_visit === null
              ? {}
              : { fromVisit: Number(row.from_visit) }),
            id: Number(row.id),
            ...(row.stepped_from === null
              ? {}
              : { steppedFrom: transitionOf(row.stepped_from) }),
            transition: transitionOf(row.transition),
            urlId: Number(row.url_id),
          }),
        );
    },

    /** A page as the person's history has it, or undefined when they have no visible visit to it. */
    personPage(url: string): undefined | PersonPage {
      const row = database
        .prepare(
          "SELECT id, url, title, last_visit, visit_count, typed_count FROM urls WHERE url = ? AND hidden = 0",
        )
        .get(url);
      return row === undefined ? undefined : personPageOf(row);
    },

    /**
     * The pages the person visited visibly from `since` to before `before`,
     * the one visited latest in that time first.
     */
    personPages(since: number, before: number): PersonPage[] {
      return database
        .prepare(
          `SELECT urls.id AS id, urls.url AS url, urls.title AS title, urls.last_visit AS last_visit, urls.visit_count AS visit_count, urls.typed_count AS typed_count, max(visits.at) AS latest
            FROM visits JOIN urls ON urls.id = visits.url_id
            WHERE ${VISIBLE} AND visits.at >= ? AND visits.at < ?
            GROUP BY urls.id ORDER BY latest DESC, urls.id DESC`,
        )
        .all(since, before)
        .map(personPageOf);
    },

    /** The person's visible pages, newest first. */
    recent(limit: number): HistoryPage[] {
      return pagesWhere("hidden = 0", [], limit);
    },

    /**
     * The person's visible pages whose title or address has every one of
     * `words` in it, newest first. Matched as SQLite's `lower` folds, so
     * only ASCII letters match in either case.
     */
    matching(words: readonly string[], limit: number): HistoryPage[] {
      const each = words.map((word) => word.toLowerCase());
      return pagesWhere(
        [
          "hidden = 0",
          ...each.map(
            () => "(instr(lower(title), ?) > 0 OR instr(lower(url), ?) > 0)",
          ),
        ].join(" AND "),
        each.flatMap((word) => [word, word]),
        limit,
      );
    },

    /** Takes a page off the person's history: their visits to it, and the row once nothing else visited it. */
    remove(url: string) {
      database.prepare("DELETE FROM fetched_titles WHERE url = ?").run(url);
      const row = statements.urlId.get(url);
      if (row === undefined) {
        wipeRemoved();
        return;
      }
      const urlId = Number(row.id);
      const had = [...visibleAmong([url])];
      const hops = Number(
        database
          .prepare(
            `DELETE FROM visits WHERE ${HOPS_AT} (SELECT at FROM visits WHERE url_id = ? AND ${VISIBLE})`,
          )
          .run(urlId).changes,
      );
      database
        .prepare("DELETE FROM visits WHERE url_id = ? AND actor = 'user'")
        .run(urlId);
      dropUnvisited(urlId);
      refresh(urlId);
      if (hops > 0) {
        dropUnvisited();
        database.exec(REFRESH);
      }
      wipeRemoved();
      pagesChanged(hops > 0 ? undefined : [url]);
      tellRemoved(had);
    },

    /**
     * Takes a page's site off the start's Frequently visited, or puts it
     * back, leaving its visits as they are.
     */
    setFrequentHidden(url: string, isHidden: boolean, at: number) {
      const host = hostnameOf(url);
      if (host === undefined) {
        return;
      }
      if (isHidden) {
        database
          .prepare(
            "INSERT INTO frequent_hidden (host, at) VALUES (?, ?) ON CONFLICT(host) DO UPDATE SET at = excluded.at",
          )
          .run(host, at);
      } else {
        database
          .prepare("DELETE FROM frequent_hidden WHERE host = ?")
          .run(host);
      }
      pagesChanged();
    },

    /**
     * The icon a page last named on a visit here, as Chromium's favicon
     * store answers a bookmark: the address it named, with its picture when
     * one is kept. The address with or without its closing slash is the same
     * page, its own spelling first.
     */
    pageIcon(
      url: string,
    ): undefined | { icon?: { bytes: Buffer; type: string }; iconUrl: string } {
      const other = url.endsWith("/") ? url.slice(0, -1) : `${url}/`;
      const row = database
        .prepare(
          "SELECT urls.favicon AS favicon, icons.bytes AS bytes, icons.type AS type FROM urls LEFT JOIN icons ON icons.url = urls.favicon WHERE urls.url IN (?, ?) AND urls.favicon IS NOT NULL ORDER BY urls.url = ? DESC LIMIT 1",
        )
        .get(url, other, url);
      if (row === undefined || typeof row.favicon !== "string") {
        return undefined;
      }
      return {
        iconUrl: row.favicon,
        ...(row.bytes instanceof Uint8Array && typeof row.type === "string"
          ? { icon: { bytes: Buffer.from(row.bytes), type: row.type } }
          : {}),
      };
    },

    /**
     * Keeps the picture of an icon a page named, where a row names it, taking
     * a kept one again at most daily. Answers whether it is one not kept
     * before, so the pages naming it can be drawn again.
     */
    keepIcon(
      iconUrl: string,
      icon: { bytes: Buffer; type: string },
      at: number,
    ) {
      const isNew =
        database.prepare("SELECT 1 FROM icons WHERE url = ?").get(iconUrl) ===
        undefined;
      const written = database
        .prepare(
          "INSERT INTO icons (url, bytes, type, at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM urls WHERE favicon = ?) ON CONFLICT(url) DO UPDATE SET bytes = excluded.bytes, type = excluded.type, at = excluded.at WHERE icons.at <= excluded.at - ?",
        )
        .run(
          iconUrl,
          icon.bytes,
          icon.type,
          at,
          iconUrl,
          ICON_REFRESH_MS,
        ).changes;
      return isNew && Number(written) > 0;
    },

    /** The page's icon, as it announced it, whoever had the tab. */
    setFavicon(url: string, favicon: string) {
      const result = database
        .prepare(
          "UPDATE urls SET favicon = ? WHERE url = ? AND favicon IS NOT ?",
        )
        .run(favicon, url, favicon);
      if (Number(result.changes) > 0) {
        pagesChanged([url]);
      }
    },

    /** The title a page a person's message linked to gave when asked. */
    setFetchedTitle(url: string, title: string, at: number) {
      database
        .prepare(
          "INSERT INTO fetched_titles (url, title, at) VALUES (?, ?, ?) ON CONFLICT(url) DO UPDATE SET title = excluded.title, at = excluded.at",
        )
        .run(url, title, at);
      pagesChanged([url]);
    },

    /** A title for the addresses of the given visits, which a redirect chain shares. */
    setTitle(visitIds: readonly number[], title: string) {
      const pages = new Map(
        visitIds.flatMap((visitId): [number, string][] => {
          const page = urlOfVisit(visitId);
          return page === undefined ? [] : [[page.id, page.url]];
        }),
      );
      const update = database.prepare(
        "UPDATE urls SET title = ? WHERE id = ? AND title IS NOT ?",
      );
      const retitled = [...pages].flatMap(([urlId, url]) =>
        Number(update.run(title, urlId, title).changes) > 0 ? [url] : [],
      );
      if (retitled.length > 0) {
        pagesChanged(retitled);
      }
    },

    /**
     * The pages the address field completes to, Chromium's "significant"
     * rule: typed at least once, counting an address the server redirected
     * from, or visible and visited often or lately. Only the last 90 days of
     * visits count, as Chromium keeps no older ones, and the pages come in
     * the order the field ranks them (`byCompletionRank`) before `limit`
     * cuts them, so a crowd of pages visited lately never pushes out one
     * typed often.
     */
    significant(limit: number, now: number): HistoryPage[] {
      return database
        .prepare(
          `SELECT urls.url AS url, urls.title AS title, urls.favicon AS favicon, urls.last_visit AS last_visit,
            count(*) FILTER (WHERE ${VISIBLE}) AS visit_count,
            count(*) FILTER (WHERE ${COMPLETES} AND transition = 'typed') AS typed_count
          FROM urls JOIN visits ON visits.url_id = urls.id AND visits.at >= ?
          GROUP BY urls.id
          HAVING typed_count >= 1 OR (urls.hidden = 0 AND (visit_count >= ? OR urls.last_visit >= ?))
          ORDER BY typed_count DESC, visit_count DESC, urls.last_visit DESC
          LIMIT ?`,
        )
        .all(
          now - COMPLETION_WINDOW_MS,
          SIGNIFICANT_VISITS,
          now - SIGNIFICANT_RECENCY_MS,
          limit,
        )
        .map(pageOf);
    },

    /**
     * The title a page set when last opened, by the person or an agent, for
     * a link written as the page's address to be drawn as, or else the one it
     * gave when a person's message linked to it. A page whose every visit
     * failed or was replaced has none worth showing. An address and the same
     * one with or without a closing slash are the same page here.
     */
    titleOf(url: string): string | undefined {
      const other = url.endsWith("/") ? url.slice(0, -1) : `${url}/`;
      const row =
        database
          .prepare(
            "SELECT title FROM urls WHERE url IN (?, ?) AND title != '' AND EXISTS (SELECT 1 FROM visits WHERE url_id = urls.id AND hidden_by IS NULL) ORDER BY url = ? DESC LIMIT 1",
          )
          .get(url, other, url) ??
        database
          .prepare(
            "SELECT title FROM fetched_titles WHERE url IN (?, ?) ORDER BY url = ? DESC LIMIT 1",
          )
          .get(url, other, url);
      return row === undefined ? undefined : String(row.title);
    },

    /**
     * What clearing from `since` would take, as the person sees it: how many
     * pages they visited visibly in that time, and the hosts of those pages,
     * most-visited first.
     */
    summary(since?: number): { count: number; hosts: string[] } {
      const rows = database
        .prepare(
          "SELECT urls.url AS url, count(*) AS visits FROM visits JOIN urls ON urls.id = visits.url_id WHERE visits.actor = 'user' AND visits.hidden_by IS NULL AND visits.at >= ? GROUP BY urls.id",
        )
        .all(since ?? 0);
      const byHost = new Map<string, number>();
      for (const row of rows) {
        const host = URL.parse(String(row.url))?.hostname;
        if (host) {
          byHost.set(host, (byHost.get(host) ?? 0) + Number(row.visits));
        }
      }
      return {
        count: rows.length,
        hosts: [...byHost]
          .toSorted(
            ([a, countA], [b, countB]) => countB - countA || a.localeCompare(b),
          )
          .map(([host]) => host),
      };
    },
  };
}

/** What the history of one workspace is called in its browser folder. */
const HISTORY_FILE_NAME = "history.db";

let opened: HistoryStore | undefined;

/**
 * The bookmarked addresses the history keeps, none until the bookmarks' module
 * has loaded. Loaded as the history opens rather than imported, since this
 * module loads before the first window (`app-stored-paths.ts`) and the
 * bookmarks bring the workspace's synced stores with them.
 */
let bookmarkedUrls: () => string[] = () => [];

/** The history of the workspace this process runs, opened on first use. */
export function getHistoryStore(): HistoryStore {
  if (!opened) {
    opened = createHistoryStore(
      path.join(workspaceBrowserDir(), HISTORY_FILE_NAME),
      { pinnedUrls: () => bookmarkedUrls() },
    );
    void import("@/electron-main/bookmarks/serve-bookmarks").then((loaded) => {
      bookmarkedUrls = loaded.bookmarkedUrls;
    });
  }
  return opened;
}

/**
 * The person's recent files where a move the app made took them: a row under
 * a move's old folder keeps its history at the same place under the new one,
 * so a file opened lately still opens after its folder moves.
 *
 * Reaches the history by its file rather than through `getHistoryStore`,
 * because a workspace moves before any store opens and the workspace being
 * settled may not be the one this process runs. For the same reason it must
 * run before the history is open: a write made behind an open store does not
 * reach what that store is already showing. A workspace with no history is
 * left without one; a failure is reported and never thrown.
 */
export function rewriteRecentFiles(
  browserDir: string,
  moves: readonly { from: string; to: string }[],
): string[] {
  const file = path.join(browserDir, HISTORY_FILE_NAME);
  if (!fs.existsSync(file)) {
    return [];
  }
  let store: HistoryStore | undefined;
  try {
    store = createHistoryStore(file);
    const moved = store.moveFiles(moves);
    return moved === 0
      ? []
      : [`wrote ${moved.toString()} recent file(s) where they went in ${file}`];
  } catch (error) {
    return [`left ${file} as it is (${String(error)})`];
  } finally {
    store?.close();
  }
}

/**
 * Writes a file the person opened into history, now, with the app an
 * external open handed it to when that is known. A failure is reported and
 * swallowed: the open itself has happened, and history is what follows it
 * rather than a gate in front of it.
 */
export function recordFileOpen(
  filePath: string,
  via: FileOpenVia,
  app?: string,
) {
  if (!keepsHistory()) {
    return;
  }
  try {
    getHistoryStore().addFileOpen({
      ...(app === undefined ? {} : { app }),
      at: Date.now(),
      path: filePath,
      via,
    });
  } catch (error) {
    logger.error("Could not record a file open", error);
  }
}
