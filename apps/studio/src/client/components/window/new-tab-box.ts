import { type TypedAddress, typedAddress } from "@/client/lib/typed-address";
import { type TypedPath } from "@/shared/typed-path";

import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import { pastedLength } from "@instrument-org/shared/pasted-text";

import {
  addressCompletion,
  bareAddress,
  type DirectoryApp,
  directoryApp,
  type KnownPage,
  type OfferedPage,
  siteOf,
} from "@/shared/window/omnibar-match";
import { type OpenPageTab } from "./open-page-tab";
import { type PageRow, pageRows } from "./page-rows";

/** What Return opens from a new tab's box, in place of sending its words. */
export type BoxOpens =
  /** The words themselves, when they are an address. */
  | { address: TypedAddress; kind: "address" }
  /** The words themselves, when they are a place on the computer. */
  | { kind: "path"; path: TypedPath }
  /** The site the box finished the words to, at its address. */
  | { kind: "site"; url: string };

/**
 * Whether a new tab's box may open what is in it: while its words are one
 * line with no space in them, and are not a slash command. A slash
 * and one name is a command unless it is a folder at the computer's root
 * that no search starts with (`/tmp`, `/Users`), which is a path. A path
 * may have spaces only where they are quoted or escaped, as a pasted one
 * has them; and a space at the end makes anything a message, so a domain
 * followed by a space is sent.
 */
function offersToOpen(words: string, path: TypedPath | undefined) {
  if (words === "" || words.includes("\n") || /\s$/.test(words)) {
    return false;
  }
  if (
    /^\/[\w:-]*$/.test(words) &&
    (words === "/" || path === undefined || path.alsoSearch)
  ) {
    return false;
  }
  if (!/\s/.test(words)) {
    return true;
  }
  return (
    path !== undefined &&
    (/^(["']).*\1$/.test(words) || !/(?<!\\)\s/.test(words))
  );
}

/**
 * The address a new tab's box takes typed words for (`typedAddress`): one a
 * browser would go to without asking, or one of the app's own. Words whose
 * address is in doubt (`node.js`, `ftp://`) are a message here.
 */
function boxAddress(words: string): TypedAddress | undefined {
  const address = typedAddress(words);
  return address?.kind === "page" && address.doubt ? undefined : address;
}

/**
 * What Return opens from a new tab's box, or nothing when it sends the
 * words: a place on the computer or an address, when that is all the box
 * holds, and the site the box wrote the rest of after the caret
 * (`completedSite`). Words with a space, a link among them, one word that
 * is no address and an address in doubt are all a message.
 */
export function boxOpens({
  completedSite,
  path,
  words,
}: {
  /** The address of the site the box finished the words to, while its rest is in the box. */
  completedSite?: string | undefined;
  path: TypedPath | undefined;
  words: string;
}): BoxOpens | undefined {
  if (!offersToOpen(words, path)) {
    return undefined;
  }
  if (path) {
    return { kind: "path", path };
  }
  if (completedSite !== undefined) {
    return { kind: "site", url: completedSite };
  }
  const address = boxAddress(words);
  return address ? { address, kind: "address" } : undefined;
}

/**
 * The rest of a site's address for a new tab's box to write in after the
 * caret, and the address it then opens: the site the words start, among
 * `pages`, while the words could be an address at all. `pages` are what the
 * address field completes to, the bookmarks and the pages history counts
 * as significant (typed once, visited often or lately), best first
 * (`byCompletionRank`), so the box and the address field finish the same words the same
 * way.
 */
export function siteToComplete(
  words: string,
  pages: KnownPage[],
): undefined | { rest: string; url: string } {
  return offersToOpen(words, undefined)
    ? siteCompletion(words, pages)
    : undefined;
}

/**
 * The pages under a new tab's box (`pageRows`), while it holds one word with
 * no space. The site the box finished the word to is left out, since the box
 * itself opens it. Nothing for a place on the computer, words with a space,
 * or a slash command.
 */
export function boxPageRows({
  completedSite,
  pages,
  path,
  words,
}: {
  /** The address of the site the box finished the words to, while its rest is in the box. */
  completedSite?: string | undefined;
  pages: OfferedPage[];
  path: TypedPath | undefined;
  words: string;
}): PageRow[] {
  return path !== undefined || /\s/.test(words) || !offersToOpen(words, path)
    ? []
    : pageRows({ leaveOut: completedSite, pages, words });
}

/** A service in the app directory whose site a row under a new tab's box opens. */
export interface BoxApp extends DirectoryApp {
  /** The directory's mark for the service. */
  icon?: string | undefined;
  slug: string;
}

/**
 * The app directory's service a new tab's box names, while it holds one word
 * that is the service's whole name or one it goes by (`directoryApp`): "gmail",
 * never "gma", since a word on its way to a message is not a site to open.
 */
export function boxApp<T extends BoxApp>({
  apps,
  path,
  words,
}: {
  apps: readonly T[];
  path: TypedPath | undefined;
  words: string;
}): T | undefined {
  return path !== undefined || /\s/.test(words) || !offersToOpen(words, path)
    ? undefined
    : directoryApp(words, apps, { whole: true });
}

/**
 * The words the command key with Return searches the web for from a new
 * tab's box, an address and a place on the computer included, while the box
 * holds no words it has a menu or a chip for: a slash being typed, a link or
 * a mention, which are written as Markdown, and a paste. Whether the words also
 * fit on one line is the box's to say (`PromptEditorRef.isOneLine`).
 */
export function boxSearchWords(words: string): string | undefined {
  const search = stripDictatedMarks(words).trim();
  if (
    search === "" ||
    pastedLength(words) > 0 ||
    search.includes("\n") ||
    /(?:^|\s)\/[\w:-]*$/.test(words) ||
    holdsChip(search)
  ) {
    return undefined;
  }
  return search;
}

/** Whether a new tab's box's words hold a link or a mention, which are written as Markdown. */
export function holdsChip(words: string): boolean {
  return words.includes("](");
}

/** A row of the list under a new tab's box. */
export type BoxRow =
  /** Starts a chat with the words, as Send does. */
  | { kind: "chat" }
  /** Opens what the box holds (`boxOpens`). */
  | { kind: "go"; opens: BoxOpens }
  /** Opens the site of the service the words name (`boxApp`). */
  | { app: BoxApp; kind: "app" }
  /** Opens a page here, naming the tab it is open in, whose Switch to tab button goes there. */
  | { kind: "page"; openTab?: OpenPageTab | undefined; row: PageRow }
  /** Searches the web for the words (`boxSearchWords`). */
  | { kind: "search" };

/**
 * The rows under a new tab's box, top to bottom: first what Return does from
 * the box, opening what it holds or else starting a chat; starting a chat
 * right under an opening row, so words that read as an address can still be
 * sent; the site of the service the words name, unless a row above or a page
 * opens that site; the pages, each open in another tab naming it; and
 * searching the web last. None while the box has nothing a row is for: no
 * words, or words on more than one line.
 */
export function boxRows({
  app,
  hasChip,
  openTabOf,
  opens,
  pages,
  search,
}: {
  app?: BoxApp | undefined;
  /** Whether the words hold a link or a mention on one line, which leaves only the chat row. */
  hasChip: boolean;
  /** The tab of this window a page is open in (`useOpenPageTab`). */
  openTabOf?: (url: string) => OpenPageTab | undefined;
  opens: BoxOpens | undefined;
  pages: PageRow[];
  /** Whether the words can be searched for. */
  search: boolean;
}): BoxRow[] {
  if (
    opens === undefined &&
    app === undefined &&
    pages.length === 0 &&
    !search &&
    !hasChip
  ) {
    return [];
  }
  const rows: BoxRow[] = opens === undefined ? [] : [{ kind: "go", opens }];
  rows.push({ kind: "chat" });
  const listedSites = new Set(
    [
      opens?.kind === "site" ? opens.url : undefined,
      opens?.kind === "address" && opens.address.kind === "page"
        ? opens.address.url
        : undefined,
      ...pages.map((row) => row.page.url),
    ]
      .filter((url) => url !== undefined)
      .map((url) => siteOf(url)),
  );
  if (app && !listedSites.has(siteOf(`https://${app.domain}/`))) {
    rows.push({ app, kind: "app" });
  }
  for (const row of pages) {
    rows.push({ kind: "page", openTab: openTabOf?.(row.page.url), row });
  }
  if (search) {
    rows.push({ kind: "search" });
  }
  return rows;
}

/**
 * What names a row under the box across a change to the list: its kind, and
 * for a site or a page its address, so the row the arrows lit stays lit, and
 * Return opens it, when the pages under it are ranked again.
 */
export function boxRowKey(row: BoxRow): string {
  switch (row.kind) {
    case "app": {
      return `app:${row.app.domain}`;
    }
    case "page": {
      return `page:${row.row.page.url}`;
    }
    case "chat":
    case "go":
    case "search": {
      return row.kind;
    }
  }
}

/**
 * The site the pages complete the words to, as the address field completes
 * them (`addressCompletion`): "git" to github.com, with the rest of its
 * address after the words. Only a site, never a page on it, and at the
 * address the person visited it by.
 */
function siteCompletion(
  words: string,
  pages: KnownPage[],
): undefined | { rest: string; url: string } {
  const rest = addressCompletion(words, pages);
  if (rest === "") {
    return undefined;
  }
  const completed =
    `${words.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "")}${rest}`.toLowerCase();
  if (/[/?#]/.test(completed)) {
    return undefined;
  }
  const visited = pages.find(
    (page) =>
      bareAddress(page.url).split(/[/?#]/)[0]?.toLowerCase() === completed,
  );
  if (!visited || !URL.canParse(visited.url)) {
    return undefined;
  }
  return { rest, url: `${new URL(visited.url).origin}/` };
}
