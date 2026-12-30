import { z } from "zod";

export const SearchEngineIdSchema = z.enum([
  "google",
  "duckduckgo",
  "bing",
  "brave",
  "kagi",
]);

export type SearchEngineId = z.output<typeof SearchEngineIdSchema>;

export const DEFAULT_SEARCH_ENGINE: SearchEngineId = "google";

/**
 * What the engine would finish typed words as: searches, and the sites it
 * names as places to go, each with its title.
 */
export const SearchSuggestionsSchema = z.object({
  searches: z.array(z.string()),
  sites: z.array(z.object({ title: z.string(), url: z.string() })),
});

export type SearchSuggestions = z.output<typeof SearchSuggestionsSchema>;

/**
 * The engines words typed into the address field can be searched with, in the
 * order they are offered. `suggest` is where each says what it would finish
 * the words as, in the OpenSearch format: the words, then a list. Google's
 * adds each one's kind, which names the sites it would go to.
 */
export const SEARCH_ENGINES: Record<
  SearchEngineId,
  {
    name: string;
    results: string;
    suggest: (input: { locale: string; query: string }) => string;
  }
> = {
  google: {
    name: "Google",
    results: "https://www.google.com/search?q=",
    suggest: ({ locale, query }) =>
      // Chromium's client: the OpenSearch format with each
      // suggestion's kind after it, sites among them (`search-engine.ts`).
      `https://www.google.com/complete/search?${new URLSearchParams({ client: "chrome", hl: locale, oe: "utf-8", q: query }).toString()}`,
  },
  duckduckgo: {
    name: "DuckDuckGo",
    results: "https://duckduckgo.com/?q=",
    suggest: ({ locale, query }) =>
      `https://duckduckgo.com/ac/?${new URLSearchParams({ kl: duckDuckGoRegion(locale), q: query, type: "list" }).toString()}`,
  },
  bing: {
    name: "Bing",
    results: "https://www.bing.com/search?q=",
    suggest: ({ locale, query }) =>
      `https://api.bing.com/osjson.aspx?${new URLSearchParams({ query, language: locale }).toString()}`,
  },
  brave: {
    name: "Brave Search",
    results: "https://search.brave.com/search?q=",
    suggest: ({ query }) =>
      `https://search.brave.com/api/suggest?${new URLSearchParams({ q: query }).toString()}`,
  },
  kagi: {
    name: "Kagi",
    results: "https://kagi.com/search?q=",
    suggest: ({ query }) =>
      `https://kagisuggest.com/api/autosuggest?${new URLSearchParams({ q: query }).toString()}`,
  },
};

const RESULTS_PAGES = Object.values(SEARCH_ENGINES).map(({ results }) => {
  const { host, pathname } = new URL(results);
  return { host, pathname };
});

/**
 * Whether a page is a results page of any engine the app offers: the
 * engine's results address and path, whatever the words.
 */
export function isSearchResultsPage(page: URL): boolean {
  const { host, pathname } = page;
  return RESULTS_PAGES.some(
    (engine) => engine.host === host && engine.pathname === pathname,
  );
}

/**
 * The engine's region code for a locale, `en-US` as `us-en`; `wt-wt` (no
 * region) when the locale names no country.
 */
function duckDuckGoRegion(locale: string) {
  const [language, country] = locale.toLowerCase().split(/[-_]/);
  return language && country ? `${country}-${language}` : "wt-wt";
}
