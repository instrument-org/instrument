import { type Session } from "electron";
import {
  SEARCH_ENGINES,
  type SearchEngineId,
  type SearchSuggestions,
} from "@/shared/search-engines";
import { z } from "zod";

/**
 * The engine's answer: the words asked about, then what it would finish them
 * as. Google's goes on with a title for each, an empty list, and what kind
 * each is (`google:suggesttype`), a site to go to being `NAVIGATION`.
 */
const SuggestionsSchema = z.tuple(
  [z.string(), z.array(z.string())],
  z.unknown(),
);
const GoogleDetailsSchema = z.tuple([
  z.string(),
  z.array(z.string()),
  z.array(z.string()),
  z.unknown(),
  z.object({ "google:suggesttype": z.array(z.string()) }),
]);

/** How long the engine has to answer before the field goes without. */
const TIMEOUT_MS = 3000;

/**
 * The longest text the engine is asked about. Longer text is more likely a
 * message or a paste than a search, and goes nowhere until it is searched for.
 */
const MAX_SUGGESTED_LENGTH = 100;

/**
 * Makes the browser's first contact with Google ahead of the first
 * search. Google serves a results page asked for over HTTP/3 and answers one
 * asked for over HTTP/2 with its bot check, and Chromium learns that a host
 * speaks HTTP/3 from an earlier answer. Asks for an empty answer, with no
 * cookies and no words.
 */
export async function contactGoogle(
  browserSession: Pick<Session, "fetch">,
): Promise<void> {
  try {
    await browserSession.fetch("https://www.google.com/generate_204", {
      credentials: "omit",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // Offline or refused: the search still goes out, over whatever it can.
  }
}

/**
 * What the search engine would finish words typed into the address field as.
 * Asked through the browser's own session, whose headers it carries, without
 * the cookies that would name a signed-in account. A slow or failed answer is
 * no suggestions: the field still searches for what was typed.
 */
export async function suggestSearches(
  browserSession: Pick<Session, "fetch">,
  {
    engine,
    locale,
    query,
    signal,
  }: {
    engine: SearchEngineId;
    locale: string;
    query: string;
    signal?: AbortSignal | undefined;
  },
): Promise<SearchSuggestions> {
  const none = { searches: [], sites: [] };
  if (query.length > MAX_SUGGESTED_LENGTH) {
    return none;
  }
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const response = await browserSession.fetch(
      SEARCH_ENGINES[engine].suggest({ locale, query }),
      {
        credentials: "omit",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      },
    );
    if (!response.ok) {
      return none;
    }
    return suggestionsOf(await response.json());
  } catch {
    return none;
  }
}

/**
 * The searches and the sites in an engine's answer. Only Google names sites;
 * one it names is left out of the searches, and one with no `http` address
 * is no site.
 */
export function suggestionsOf(body: unknown): SearchSuggestions {
  const detailed = GoogleDetailsSchema.safeParse(body);
  if (detailed.success) {
    const [, words, titles, , details] = detailed.data;
    const kinds = details["google:suggesttype"];
    const searches: string[] = [];
    const sites: SearchSuggestions["sites"] = [];
    words.forEach((word, index) => {
      if (kinds[index] !== "NAVIGATION") {
        searches.push(word);
      } else if (/^https?:\/\//i.test(word) && URL.canParse(word)) {
        sites.push({ title: titles[index] ?? "", url: word });
      }
    });
    return { searches, sites };
  }
  const plain = SuggestionsSchema.safeParse(body);
  return { searches: plain.success ? plain.data[1] : [], sites: [] };
}
