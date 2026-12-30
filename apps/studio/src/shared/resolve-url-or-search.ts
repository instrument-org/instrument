import {
  DEFAULT_SEARCH_ENGINE,
  isSearchResultsPage,
  SEARCH_ENGINES,
  type SearchEngineId,
} from "@/shared/search-engines";
import { parse } from "tldts";

/**
 * The in-app browser's address bar doubles as a search box. Input that resolves
 * to a host is navigated to; anything else is treated as a query and handed to
 * a web search, rather than being force-loaded as a (usually broken) https://
 * URL. This mirrors how a browser omnibox routes typed input.
 *
 * Returns the URL to navigate to, or `undefined` for empty input.
 */
export function resolveUrlOrSearch(input: string): string | undefined {
  const trimmed = input.trim();
  if (!trimmed) {
    return undefined;
  }
  // Explicit scheme (https://, file://, ...), an about: page or a web page's source -> load as typed.
  if (
    /^[a-z][a-z0-9+.-]*:\/\/|^about:|^view-source:https?:\/\//i.test(trimmed)
  ) {
    return trimmed;
  }
  // Only the authority decides URL-vs-search; a path or query after a real host
  // doesn't turn the input into a search.
  const authority = trimmed.split(/[/?#]/, 1)[0] ?? trimmed;
  if (looksLikeHost(authority) || isIntranetAddress(trimmed)) {
    return `${defaultSchemeOf(authority)}://${trimmed}`;
  }
  return webSearchUrl(trimmed);
}

/**
 * A name on the local network followed by a path, as Chrome reads one: a
 * single word with a letter in it and then a slash (`go/foo`, `wiki/page`,
 * `nas/`). The word alone is a search.
 */
export function isIntranetAddress(input: string): boolean {
  return /^(?=[\w-]*[a-z])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\/\S*$/i.test(input);
}

/**
 * The scheme a typed address without one loads over, Chrome's rule: `http`
 * for a host only a local network can have (an IP address, loopback, a name
 * of one word, a name whose ending no public registry gives out such as
 * `raspberrypi.local`), `https` for a public name. A public name tried over
 * `https` falls back to `http` when that fails (the main process does it,
 * told by `noteHttpsByDefault`).
 */
export function defaultSchemeOf(authority: string): "http" | "https" {
  if (isLoopbackHost(authority)) {
    return "http";
  }
  const { domain, isIcann, isIp, isPrivate } = parse(
    authority.replace(/:\d+$/, ""),
    { allowPrivateDomains: true },
  );
  return isIp || domain == null || (isIcann !== true && isPrivate !== true)
    ? "http"
    : "https";
}

let searchEngine: SearchEngineId = DEFAULT_SEARCH_ENGINE;

/** Keeps {@link webSearchUrl} on the engine the person chose. */
export function setSearchEngine(engine: SearchEngineId) {
  searchEngine = engine;
}

/** The chosen engine's results page for words typed into the address field. */
export function webSearchUrl(words: string): string {
  return SEARCH_ENGINES[searchEngine].results + encodeURIComponent(words);
}

/** The name of the engine {@link webSearchUrl} searches with, such as Google. */
export function webSearchEngineName(): string {
  return SEARCH_ENGINES[searchEngine].name;
}

/**
 * The words a page searched the web for, when it is a results page of any
 * engine the app offers, so searches made before a switch of engine count.
 */
export function searchedWordsOf(url: string): string | undefined {
  // Lists ask this of every page visited, and reading an address costs far more than this look.
  if (!url.includes("q=")) {
    return undefined;
  }
  let page: URL;
  try {
    page = new URL(url);
  } catch {
    return undefined;
  }
  const words = isSearchResultsPage(page)
    ? page.searchParams.get("q")?.trim()
    : undefined;
  return words || undefined;
}

/** What a row that searches the web for typed words says, in every field that offers one. */
export function webSearchLabel(words: string): string {
  return `Search the web for “${words}”`;
}

function isLoopbackHost(authority: string): boolean {
  const host = authority.replace(/:\d+$/, "").toLowerCase();
  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "0.0.0.0" ||
    host === "[::1]"
  );
}

export function looksLikeHost(authority: string): boolean {
  if (!authority || /\s/.test(authority)) {
    return false;
  }
  if (isLoopbackHost(authority)) {
    return true;
  }
  const host = authority.replace(/:\d+$/, "");
  // A bare hostname with an explicit port -> a dev server or intranet host
  // (e.g. myserver:3000) with no public-suffix TLD to validate against.
  if (host !== authority && host.length > 0) {
    return true;
  }
  // An IP literal, or a hostname whose TLD is in the public suffix list
  // (openai.com, a.b.co.uk) -> navigate. Validating the suffix is what routes a
  // bare word or a phrase-with-a-period ("foo.zzzzz", "node.js tutorial") to
  // search instead of force-loading it as a broken URL.
  const { domain, isIcann, isIp, isPrivate } = parse(host, {
    allowPrivateDomains: true,
  });
  return isIp || (domain != null && (isIcann === true || isPrivate === true));
}
