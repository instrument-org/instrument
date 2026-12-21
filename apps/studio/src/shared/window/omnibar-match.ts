import { segmentsOf } from "@/shared/window/host-path";
import { isPathLike } from "@/shared/typed-path";
import { boundedFuzzy } from "@/shared/bounded-fuzzy";
import { searchedWordsOf } from "@/shared/resolve-url-or-search";
import { withoutWww } from "@instrument-org/shared";
import { type PickLog, picksStartingWith } from "@/shared/remembered-picks";

/** A page the field can offer again: one the browser showed, or a bookmark. */
export interface KnownPage {
  title: string;
  url: string;
}

/** A page a field can offer to open: a bookmark, or one the person visited, with the icon it last announced. */
export interface OfferedPage extends KnownPage {
  /** When the person last visited it, epoch ms; absent for a bookmark never opened. */
  at?: number | undefined;
  favicon: string | undefined;
}

/** A page the address field may finish typed words to, with what ranks it. */
export interface CompletablePage extends KnownPage {
  /** When the person last visited it, epoch ms; absent for a bookmark never opened. */
  at?: number | undefined;
  /** How many times the person opened it by its address: typed, from a bookmark, or a server redirect from one. */
  typedCount: number;
  visitCount: number;
}

/**
 * Chrome's order for inline completion (its HistoryURL provider): the pages
 * opened most by their address first, then the most visited, then the
 * newest.
 */
export function byCompletionRank(a: CompletablePage, b: CompletablePage) {
  return (
    b.typedCount - a.typedCount ||
    b.visitCount - a.visitCount ||
    (b.at ?? 0) - (a.at ?? 0)
  );
}

/** A folder's entry, as the folder listing gives it. */
export interface ListedEntry {
  hidden?: boolean | undefined;
  kind: "file" | "folder";
  name: string;
  path: string;
}

/** What typed words are in the computer's terms: the folder they are in, and the start of a name in it. */
export interface PathQuery {
  /** The folder the words are in, as a host path. */
  folder: string;
  /** The words up to and including that folder, as written, so a name goes on the end of them. */
  lead: string;
  /** The start of the name the words are reaching for; empty after a separator. */
  prefix: string;
}

const fuzzy = boundedFuzzy({ intraMode: 1 });

/** An address as a person reads it: the host and the path, no scheme, no trailing slash. */
export function shownAddress(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  const parsed = new URL(url);
  const path = parsed.pathname === "/" ? "" : parsed.pathname;
  return `${withoutWww(parsed.host)}${path}${parsed.search}`.replace(/\/$/, "");
}

/**
 * An address as a person types it: no scheme, no `www.`, no trailing slash.
 * What the field completes against and what its rows say under a title.
 */
export function bareAddress(url: string): string {
  return url
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/$/, "");
}

/** The site a page is on, as a row names where it lives: `zendesk.com`. */
export function siteOf(url: string): string {
  return bareAddress(url).split(/[/?#]/)[0] ?? "";
}

/** The name of the folder a path is in, as a row names where it lives. */
export function folderNameOf(hostPath: string): string | undefined {
  return segmentsOf(hostPath).at(-2);
}

/**
 * The rest of an address the typed words are the start of, for the field to
 * write in ahead of the caret the way a browser's does. A site whole comes
 * before a page on it, so "git" becomes github.com rather than the last
 * issue read there; an address only once the words reach past its site.
 * Pages are best first (`byCompletionRank`), and the best that fits wins.
 * Words that start with `http://` or `https://` finish to the pages at that
 * scheme.
 */
export function addressCompletion(typed: string, pages: KnownPage[]): string {
  if (!typed || /\s/.test(typed)) {
    return "";
  }
  const scheme = /^https?:\/\//i.exec(typed)?.[0].toLowerCase();
  const lower = typed
    .slice(scheme?.length ?? 0)
    .toLowerCase()
    .replace(/^www\./, "");
  if (lower === "") {
    return "";
  }
  const addresses = (
    scheme === undefined
      ? pages
      : pages.filter((page) => page.url.toLowerCase().startsWith(scheme))
  ).map((page) => bareAddress(page.url));
  const sites = addresses.map((address) => address.split("/")[0] ?? address);
  const found =
    sites.find((site) => site.toLowerCase().startsWith(lower)) ??
    addresses.find((address) => address.toLowerCase().startsWith(lower));
  return found ? found.slice(lower.length) : "";
}

/** How many letters the field waits for before it finishes words to a page's title, Chrome's minimum. */
const TITLE_COMPLETION_MIN = 3;

/**
 * The rest of a page's title, or of the words typed when it was picked, for
 * the field to write in ahead of the caret, and the page it then opens: a
 * page picked from the field before (`picks`, whose ids are `page:<url>`)
 * for words that go on from these. Chrome's rich autocompletion, which
 * finishes a title only for a page picked before, never one merely visited,
 * and only from three letters. The title comes first, then the words typed
 * for it, then the newest pick. A page no longer among `pages` is skipped.
 */
export function pickedPageCompletion(
  typed: string,
  picks: PickLog,
  pages: readonly KnownPage[],
  now: number,
): undefined | { rest: string; url: string } {
  if (typed.trim().length < TITLE_COMPLETION_MIN || /^\s/.test(typed)) {
    return undefined;
  }
  const lower = typed.toLowerCase();
  const titles = new Map(pages.map((page) => [page.url, page.title]));
  const picked = picksStartingWith(picks, typed, now).flatMap((pick) => {
    const url = pick.picked.startsWith("page:")
      ? pick.picked.slice("page:".length)
      : undefined;
    const title = url === undefined ? undefined : titles.get(url);
    return url === undefined || title === undefined
      ? []
      : [{ title, typed: pick.typed, url }];
  });
  // Words that already say all of it leave nothing to write in.
  const byTitle = picked.find(
    ({ title }) =>
      title.length > typed.length && title.toLowerCase().startsWith(lower),
  );
  if (byTitle) {
    return { rest: byTitle.title.slice(typed.length), url: byTitle.url };
  }
  const byWords = picked.find(
    (pick) => pick.typed.length > typed.length && pick.typed.startsWith(lower),
  );
  return byWords
    ? { rest: byWords.typed.slice(typed.length), url: byWords.url }
    : undefined;
}

/**
 * Things in a list the words name, best first: a name the words start, then
 * one with a word the words start, then one holding the words anywhere, then
 * one holding the words' letters in order and close together, which is the
 * matcher the app's other searches use.
 */
export function matchNames<T>(
  typed: string,
  items: T[],
  nameOf: (item: T) => string,
): T[] {
  const lower = typed.trim().toLowerCase();
  if (!lower) {
    return [];
  }
  const names = items.map((item) => nameOf(item).toLowerCase());
  const tier = (name: string) =>
    name.startsWith(lower)
      ? 0
      : name.split(/[\s\-_./]+/).some((word) => word.startsWith(lower))
        ? 1
        : name.includes(lower)
          ? 2
          : undefined;
  const loose = new Set(fuzzy.filter(names, lower) ?? []);
  return items
    .map((item, index) => ({
      item,
      rank: tier(names[index] ?? "") ?? (loose.has(index) ? 3 : undefined),
    }))
    .filter(
      (entry): entry is { item: T; rank: number } => entry.rank !== undefined,
    )
    .sort((a, b) => a.rank - b.rank)
    .map((entry) => entry.item);
}

/**
 * The person's earlier web searches the typed words start, or start a word
 * of, read from the results pages among `pages` (newest first), each once
 * whatever its case, with when its newest results page was visited. Not the
 * words themselves, which the first row searches.
 */
export function pastSearches(
  words: string,
  pages: (KnownPage & { at?: number | undefined })[],
): { at: number | undefined; searched: string }[] {
  const lower = words.trim().toLowerCase();
  if (lower === "") {
    return [];
  }
  const seen = new Set<string>();
  return pages.flatMap((page) => {
    const searched = searchedWordsOf(page.url);
    if (searched === undefined) {
      return [];
    }
    const key = searched.toLowerCase();
    if (
      key === lower ||
      seen.has(key) ||
      !(key.startsWith(lower) || key.includes(` ${lower}`))
    ) {
      return [];
    }
    seen.add(key);
    return [{ at: page.at, searched }];
  });
}

/**
 * Whether typed words may be sent to the search engine for suggestions:
 * search words, never a path or an address. One word carrying a slash,
 * backslash, port, query, fragment, or user is an address or a path (a pasted
 * link without its scheme, a reset link, `Documents/tax.pdf`), and a long
 * paste is more likely a secret than a search.
 */
export function isSearchWords(words: string): boolean {
  if (words === "" || words.length > 200) {
    return false;
  }
  if (isPathLike(words) || /^[a-z][a-z0-9+.-]*:\/\//i.test(words)) {
    return false;
  }
  return /\s/.test(words) || !/[/\\?#@]|:\d/.test(words);
}

/**
 * Typed words as a place on the computer, the way a folder window's own path
 * field reads them: whole from the root, the home folder or a drive, and
 * otherwise from the folder the field is over, so a name typed bare is one in
 * that folder.
 */
export function pathQuery(
  typed: string,
  { here, home }: { here: string; home: string },
): PathQuery {
  // The home folder on its own is a folder, not the start of a name in one.
  if (typed === "~") {
    return { folder: home, lead: "~/", prefix: "" };
  }
  const cut = Math.max(typed.lastIndexOf("/"), typed.lastIndexOf("\\"));
  const lead = typed.slice(0, cut + 1);
  const prefix = typed.slice(cut + 1);
  const folder = hostPathOf(lead, { here, home });
  // A folder's own path, short of the separator a name would follow, unless
  // the separator is all there is of it: the root, or a drive's.
  return {
    folder: /^(?:[\\/]|[A-Z]:[\\/])$/i.test(folder)
      ? folder
      : folder.replace(/[\\/]+$/, ""),
    lead,
    prefix,
  };
}

/**
 * Written words as a host path: `~` is the home folder, a path from the root
 * or a drive stands as it is, and anything else is under `here`.
 */
export function hostPathOf(
  written: string,
  { here, home }: { here: string; home: string },
): string {
  const separator = here.includes("\\") && !here.includes("/") ? "\\" : "/";
  const absolute =
    written === "~" || /^~[\\/]/.test(written)
      ? `${home}${written.slice(1)}`
      : /^(?:\/|[A-Z]:[\\/])/i.test(written)
        ? written
        : written === ""
          ? here
          : `${here.replace(/[\\/]+$/, "")}${separator}${written}`;
  return resolveDots(absolute);
}

/**
 * The entries of a folder the start of a name reaches, best first: names it
 * starts, then names holding it, folders ahead of files in each, then by
 * name. Hidden entries only once the name typed starts the way theirs do.
 */
export function matchEntries<T extends ListedEntry>(
  prefix: string,
  entries: T[],
): T[] {
  const lower = prefix.toLowerCase();
  const showsHidden = prefix.startsWith(".");
  const visible = entries.filter(
    (entry) => showsHidden || (!entry.hidden && !entry.name.startsWith(".")),
  );
  const byKindThenName = (a: T, b: T) =>
    a.kind === b.kind
      ? a.name.localeCompare(b.name, undefined, { numeric: true })
      : a.kind === "folder"
        ? -1
        : 1;
  const leading = visible
    .filter((entry) => entry.name.toLowerCase().startsWith(lower))
    .sort(byKindThenName);
  const containing = lower
    ? visible
        .filter(
          (entry) =>
            !entry.name.toLowerCase().startsWith(lower) &&
            entry.name.toLowerCase().includes(lower),
        )
        .sort(byKindThenName)
    : [];
  return [...leading, ...containing];
}

/** A service in the app directory, as the address field finds it. */
export interface DirectoryApp {
  aliases?: readonly string[] | undefined;
  domain: string;
  name: string;
  /** Lower is used more. */
  rank?: number | undefined;
  tier: "featured" | "hidden" | "listed";
}

/**
 * The directory's service that one typed word is the start of, by its name,
 * another name or its domain, from three letters on: the one used most when
 * several are. A hidden service, words with a space, and words that are an
 * address already find none. `whole` finds one only by its name or another
 * name in full, for a box whose words are more likely a message.
 */
export function directoryApp<T extends DirectoryApp>(
  typed: string,
  apps: readonly T[],
  { whole = false }: { whole?: boolean } = {},
): T | undefined {
  const word = typed
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  if (word.length < 3 || /[\s/:\\]/.test(word)) {
    return undefined;
  }
  const squeezed = (name: string) =>
    name.toLowerCase().replace(/[\s.\-_']/g, "");
  const names = (app: T) => [app.name, ...(app.aliases ?? [])].map(squeezed);
  const fits = (app: T) =>
    whole
      ? names(app).includes(squeezed(word))
      : names(app).some((name) => name.startsWith(word)) ||
        withoutWww(app.domain.toLowerCase()).startsWith(word);
  return apps
    .filter((app) => app.tier !== "hidden" && fits(app))
    .sort(
      (a, b) =>
        (a.rank ?? Number.POSITIVE_INFINITY) -
          (b.rank ?? Number.POSITIVE_INFINITY) || a.name.length - b.name.length,
    )[0];
}

/** `.` and `..` walked out of a path, never above its root. */
function resolveDots(path: string): string {
  if (!/(?:^|[\\/])\.\.?(?:[\\/]|$)/.test(path)) {
    return path;
  }
  const separator = path.includes("\\") && !path.includes("/") ? "\\" : "/";
  const root = /^[A-Z]:[\\/]/i.test(path) ? path.slice(0, 3) : "/";
  const names: string[] = [];
  for (const name of path.slice(root.length).split(/[\\/]+/)) {
    if (name === "..") {
      names.pop();
    } else if (name !== "." && name !== "") {
      names.push(name);
    }
  }
  const trailing = /[\\/]$/.test(path) && names.length > 0 ? separator : "";
  return `${root}${names.join(separator)}${trailing}`;
}
