import { type PlanRefusal } from "@instrument-org/shared";
import { z } from "zod";

const WebSearchRequestSchema = z.object({
  query: z.string().min(1),
});

// The contract of the platform's own search endpoint, not of whichever engine
// sits behind it: the server normalizes the engine's results, so it can change
// engines without a client release.
const WebSearchResultSchema = z.object({
  author: z.string().optional(),
  // The site icon and the page's lead image. Optional because a server that
  // predates them omits both, and because not every page has either.
  favicon: z.string().optional(),
  image: z.string().optional(),
  publishedDate: z.string().optional(),
  // The part of the page that answers the query, as markdown.
  text: z.string(),
  title: z.string().optional(),
  url: z.string(),
});

export const WebSearchResponseSchema = z.object({
  results: z.array(WebSearchResultSchema),
});

export type WebSearchClient = ({
  ahead,
  input,
  sessionId,
  signal,
}: {
  /** The chat's own search, which goes ahead of its tasks' requests in line. */
  ahead?: boolean;
  input: WebSearchRequest;
  /**
   * The session the platform files the search's usage under, named as a
   * chat request names it, so a search and the turn that asked for it share
   * one session in the usage records.
   */
  sessionId: string;
  signal: AbortSignal;
}) => Promise<WebSearchClientResult>;
export type WebSearchClientResult =
  | { data: WebSearchResponse; ok: true }
  | {
      errorMessage: string;
      // `payment-required` and `not-authenticated` are the user's to resolve;
      // everything else is ours to absorb (see the fallback in lib/web-search).
      errorType: "not-authenticated" | "payment-required" | "request-failed";
      ok: false;
      /**
       * The platform turned the search away for the account's plan
       * (`subscription-required`, or `usage-limit-exceeded` while the free
       * allowance is spent), and what it said.
       */
      refusal?: PlatformSearchRefusal;
      responseBody?: string;
    };

/**
 * What a web search through the platform is sent with, which the app hands
 * over for each search: where it goes, the headers that sign it with the
 * account's token, and the country the system's region names.
 */
export interface PlatformSearchRequest {
  headers: Record<string, string>;
  url: string;
  /** Biases ranking toward local results ("weather", "DMV hours"). */
  userLocation?: string;
}

/** Why the platform refused a search for the account's plan, as it said. */
export type PlatformSearchRefusal = PlanRefusal;

type WebSearchRequest = z.output<typeof WebSearchRequestSchema>;

export type WebSearchResult = z.output<typeof WebSearchResultSchema>;

type WebSearchResponse = z.output<typeof WebSearchResponseSchema>;

/** What a search answers once its signal ends it. */
export const WEB_SEARCH_CANCELED = {
  errorMessage: "Web search was cancelled.",
  errorType: "request-failed",
  ok: false,
} as const satisfies WebSearchClientResult;

export const unavailableWebSearchClient: WebSearchClient = () =>
  Promise.resolve({
    errorMessage: "Web search is unavailable in this environment.",
    errorType: "request-failed",
    ok: false,
  });
