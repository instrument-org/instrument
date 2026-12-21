/** How much of a path, query and fragment a bare link shows after its host. */
const MAX_SHOWN_TAIL_LENGTH = 30;

/** How long a path may run once its middle names are cut to an ellipsis. */
const MAX_CUT_PATH_LENGTH = 40;

/** A bare link's label, drawn short. */
export interface TidyLink {
  /**
   * The host and as much of the rest as reads: all of it, its path without
   * the query, or the path's first and last names around an ellipsis.
   */
  shown: string;
  /** Whether more of the address follows than a trailing slash, which an ellipsis says. */
  cut: boolean;
}

/**
 * A link written as its own address, as a shorter label: no scheme, no
 * `www.`, the host whole, and the rest cut at a reading length, from the
 * middle where it can be, since the end of a path names the page. Undefined when
 * the label is words someone chose rather than the address, or when the
 * address is not a web page.
 *
 * Escapes that stand for letters, digits and the few marks a path spells with
 * are shown as those characters, so a page named in another language reads in
 * it. Any other escape stays as written: a space or a control character
 * decoded into a label is one that can disguise where the rest of it goes.
 */
export function tidyLink(href: string, label: string): TidyLink | undefined {
  if (label !== href && `http://${label}` !== href) {
    return undefined;
  }
  const match = /^(https?:\/\/)?(www\.)?([^/?#]+)(.*)$/iu.exec(label);
  if (!match || !isPlainWebAddress(href)) {
    return undefined;
  }
  const [, , , host = "", tail = ""] = match;
  const readable = decodeReadable(tail);
  // A trailing slash says nothing a reader needs.
  const trimmed = readable.replace(/\/$/u, "");
  const shownTail = shortTail(trimmed);
  return { cut: shownTail.cut, shown: `${host}${shownTail.shown}` };
}

/**
 * What follows a host, at a reading length: whole when it is short, else its
 * path without the query and fragment, else the path's first and last names
 * with an ellipsis for the ones between (`/freshdesk/…/compare-plans`), else
 * the last name alone, and only when none of those fits, its start.
 */
function shortTail(tail: string): { cut: boolean; shown: string } {
  if (tail.length <= MAX_SHOWN_TAIL_LENGTH) {
    return { cut: false, shown: tail };
  }
  const pathEnd = tail.search(/[?#]/u);
  const path = (pathEnd === -1 ? tail : tail.slice(0, pathEnd)).replace(
    /\/$/u,
    "",
  );
  const cut = pathEnd !== -1;
  if (path.length <= MAX_SHOWN_TAIL_LENGTH) {
    return { cut, shown: path };
  }
  // A path starts with its separator, so its first name is the second part.
  const names = path.split("/");
  const [, first] = names;
  const last = names.at(-1);
  if (names.length > 3 && first !== undefined && last !== undefined) {
    for (const shown of [`/${first}/…/${last}`, `/…/${last}`]) {
      if (shown.length <= MAX_CUT_PATH_LENGTH) {
        return { cut, shown };
      }
    }
  }
  return { cut: true, shown: tail.slice(0, MAX_SHOWN_TAIL_LENGTH) };
}

/**
 * A web page's address with no user or password in it. One with them is left
 * as written: `https://github.com@evil.test` shortened reads as GitHub.
 */
function isPlainWebAddress(href: string) {
  const url = URL.parse(href);
  return (
    (url?.protocol === "http:" || url?.protocol === "https:") &&
    url.username === "" &&
    url.password === ""
  );
}

const READABLE = /^[\p{L}\p{N}\p{M}()!*'~_.-]+$/u;

function decodeReadable(text: string): string {
  return text.replace(/(?:%[0-9a-f]{2})+/giu, (run) => {
    try {
      const decoded = decodeURIComponent(run);
      return READABLE.test(decoded) ? decoded : run;
    } catch {
      return run;
    }
  });
}

/** How long a page's title runs as a link's label before it is cut. */
const MAX_TITLE_LENGTH = 80;

// What a page puts between its own name and the site's: "Chili | Serious
// Eats", "Amazon.com: Voss Water", "Fix · GitHub", "Install :: Support",
// "Home / X".
const TITLE_SEPARATOR = /(\s(?:[|·•–—/-]|::)\s|:\s)/u;

// The unread count a page puts before its title: "(1) Home", "(9+) Inbox".
// Two digits at most, so "(500) Days of Summer" keeps its number.
const UNREAD_COUNT = /^\(\d{1,2}\+?\)\s+/u;

/**
 * A page's title as a link's label: without the site's name at either end,
 * which the site's icon in front already says, without an unread count, and
 * cut at a reading length.
 * Undefined when the title is the site's name and nothing else, which a page
 * behind a sign-in answers with: a link to one page labeled "Notion" says
 * less than its address does.
 */
export function titleLabel(title: string, href: string): string | undefined {
  const names = siteNamesOf(href);
  const whole = title.trim().replace(UNREAD_COUNT, "");
  if (isSiteName(whole, names)) {
    return undefined;
  }
  const trimmed = withoutSiteName(whole, names);
  if (trimmed.length <= MAX_TITLE_LENGTH) {
    return trimmed;
  }
  const cut = trimmed.slice(0, MAX_TITLE_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > MAX_TITLE_LENGTH / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * Whether a piece of a title is the site's name: a few words spelling one of
 * the words in its host, the way "Wikimedia Commons" spells commons.wikimedia.org.
 * A host's word of one or two letters turns up inside ordinary words, so it has
 * to be the whole piece, as "X" is for x.com.
 */
function isSiteName(segment: string, names: string[]): boolean {
  const folded = segment.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return (
    segment.split(/\s+/u).length <= 3 &&
    names.some((name) =>
      name.length < 3 ? folded === name : folded.includes(name),
    )
  );
}

function withoutSiteName(title: string, names: string[]): string {
  // Segments at the even places, the separators between them at the odd.
  const parts = title.split(TITLE_SEPARATOR);
  if (parts.length < 3) {
    return title;
  }
  if (isSiteName(parts.at(-1) ?? "", names)) {
    return parts.slice(0, -2).join("").trim();
  }
  if (isSiteName(parts[0] ?? "", names)) {
    return parts.slice(2).join("").trim();
  }
  return title;
}

/** The words a site's name is spelled from in its host: `seriouseats` for www.seriouseats.com. */
function siteNamesOf(href: string): string[] {
  const host = URL.parse(href)?.hostname ?? "";
  return host
    .split(".")
    .slice(0, -1)
    .filter((label) => label !== "www");
}
