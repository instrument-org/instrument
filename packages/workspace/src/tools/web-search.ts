import { TOOL_NAMES } from "./name";
import ms from "ms";
import { ok } from "neverthrow";
import { dedent } from "radashi";
import { PlanRefusalSchema } from "@instrument-org/shared";
import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { z } from "zod";

import { TOOL_EXPLANATION_PARAM_NAME } from "../constants";
import { allocateFairShare } from "../lib/fair-share";
import { truncateWithoutSplitting } from "../lib/sanitize-model-text";
import { webSearch } from "../lib/web-search";
import { readWebSearchResults } from "../lib/web-search-results";
import { getWorkspaceConfig } from "../lib/workspace-config";
import { getWorkspaceServerURL } from "../logic/server/url";
import { type ChatId } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import { ProviderOutputSchema, UsageOutputSchema } from "./base";
import {
  CapabilityFailure,
  defineCapability,
} from "../lib/capabilities/define";
import { modelTool, recordedResult } from "../lib/capabilities/tool";
import { ConnectionDropSchema } from "../schemas/connection-drop";
import { connectionDropLine } from "../model-text/notes/connection-drop-line";
import { dropsBetween } from "../lib/connection-drops";

/** The parts of a result the text budget acts on, in either backend's shape. */
type BudgetedSearch =
  | {
      kind: "excerpts";
      sources: readonly {
        sameAs?: z.output<typeof SameExcerptSchema>;
        text: string;
      }[];
    }
  | { kind: "summary"; text: string };

const INPUT_PARAMS = {
  query: "query",
} as const;

/**
 * How much retrieved text one search may put in front of the model.
 *
 * Nothing upstream promises how much a search returns: six excerpts a call is
 * an observed habit of the current backend, not a contract, and a model that
 * fires five searches in one step multiplies whatever it is by five. This is
 * what one call costs at most, in the same character currency the fetch, file,
 * and skill limits already spend. It covers excerpt and summary text only --
 * the preamble and the source list are small, fixed, and are exactly what makes
 * a shortened result still worth having, since a URL is the way back to the
 * page the excerpt came from.
 *
 * The number has to sit well under what the backend already returns to do
 * anything. It caps each excerpt at 3,000 characters and ranks six of them, so
 * a full search arrives at 18,000 and a budget anywhere near that is inert: a
 * measured 13-search session spent 178,640 characters on excerpts, and 16,000
 * would have recovered 5.6% of it. 10,000 recovers 37%, and costs each of six
 * sources roughly 1,666 characters, so the back half of a maximal excerpt is
 * what pays for it.
 *
 * Applied here rather than to the stored value, so a session that recorded an
 * oversized search before this existed stops paying for it on the next replay.
 */
const SEARCH_TEXT_BUDGET = 10_000;

const SHORTENING_NOTE = `Some retrieved text below was shortened so that one search cannot fill the context window. Each shortened passage says so at the point it was cut, and the source list is complete: fetch a source's URL with ${TOOL_NAMES.webFetch} when you need more of that page than is shown here.`;

/**
 * Says that boilerplate was removed, since the alternative is a result that
 * reads as the whole of what its page had to say.
 *
 * Unlike the shortening note there is no per-line marker to pair this with: a
 * marker where each dropped line stood would cost more than the line did and
 * would break up the text it is meant to make readable. One sentence for the
 * search, and only when something was actually dropped.
 */
function boilerplateNote(lines: number): string {
  return `${lines} ${lines === 1 ? "line that appeared" : "lines that appeared"} in three or more of these results -- site navigation, buttons, and other repeated page furniture -- ${lines === 1 ? "is" : "are"} shown under the first result carrying ${lines === 1 ? "it" : "them"} and omitted from the rest. Nothing unique to a page was removed; fetch a source's URL with ${TOOL_NAMES.webFetch} to see one whole.`;
}

/**
 * A query naming nothing to search for.
 *
 * Observed in a real session: a model batching parallel calls sent a literal
 * `noop`, which reached the backend, cost a search, and came back with 12k
 * characters about the word. There is no result that answers it, so it is worth
 * saying so instead of spending the call. Kept to the one string we have seen
 * rather than guessing at a family of placeholders.
 */
const PLACEHOLDER_QUERY = "noop";

const EXCERPTS_PREAMBLE =
  "Everything below is ranked web results and the part of each page that matched the query, served from the search backend's index rather than fetched now: an excerpt can be days or months out of date, and a date inside one says when that page was captured, not what is true today. Each excerpt is a portion of its page, not the whole source and not a verified answer: it can omit context, be inaccurate, or fail to support the apparent claim, so read the source when your answer depends on one specific fact, and especially on a price, a version, or whether something is in stock.";

const SUMMARY_PREAMBLE =
  "Everything below is a search model's summary of pages it retrieved. It is not verbatim source text and not a verified answer: it can be inaccurate or out of date, and it can cite a page that does not support the claim, so confirm anything your answer depends on.";

const SameExcerptSchema = z.object({
  /** The source's 1-based rank in that search. */
  position: z.number(),
  query: z.string(),
});

const ExcerptResultsSchema = z.object({
  kind: z.literal("excerpts"),
  sources: z.array(
    z.object({
      author: z.string().optional(),
      favicon: z.string().optional(),
      image: z.string().optional(),
      publishedDate: z.string().optional(),
      /**
       * An earlier search in the window that showed this excerpt byte for
       * byte, which the excerpt is sent as a pointer to. Never stored: set on
       * the copy a request renders, by `markRepeatSearchSources`.
       */
      sameAs: SameExcerptSchema.optional(),
      text: z.string(),
      title: z.string().optional(),
      url: z.string(),
    }),
  ),
});

const SummaryResultsSchema = z.object({
  kind: z.literal("summary"),
  // The model that wrote the summary, where the search was routed to one of
  // ours. A search Claude Code ran inside a Claude account's step reports
  // neither it nor its usage.
  modelId: z.string().optional(),
  // Present only when the provider served a different model than the search
  // was routed to.
  modelIdServed: z.string().optional(),
  provider: ProviderOutputSchema.optional(),
  sources: z.array(
    z.object({
      title: z.string().optional(),
      url: z.string(),
    }),
  ),
  text: z.string(),
  usage: UsageOutputSchema.optional(),
});

export const webSearchCapability = defineCapability({
  input: z.object({
    [INPUT_PARAMS.query]: z.string().meta({
      description: `The search query describing what information to find. Generate this after ${TOOL_EXPLANATION_PARAM_NAME}.`,
    }),
  }),
  name: "web.search",
  output: z.object({
    /** Ranked pages with an excerpt each, or a search model's summary of them. */
    kind: z.enum(["excerpts", "summary"]),
    sources: z.array(
      z.object({
        author: z.string().optional(),
        favicon: z.string().optional(),
        image: z.string().optional(),
        published_date: z.string().optional(),
        text: z.string().optional(),
        title: z.string().optional(),
        url: z.string(),
      }),
    ),
    /** The summary, where the search was summarized. */
    text: z.string().optional(),
  }),
  async run({ query }, ctx) {
    const last = await recordedResult(
      searchOutputs({
        chatId: ctx.chatId,
        model: await ctx.callingModel(),
        query,
        sessionId: ctx.sessionId,
        signal: ctx.signal ?? new AbortController().signal,
      }),
    );
    const output = last?.isOk() ? last.value : undefined;
    if (output === undefined) {
      throw new CapabilityFailure("The search was cancelled.");
    }
    if (output.state === "failure") {
      throw new CapabilityFailure(output.errorMessage);
    }
    const { results } = output;
    return results.kind === "excerpts"
      ? {
          kind: results.kind,
          sources: results.sources.map(({ publishedDate, ...source }) => ({
            ...source,
            ...(publishedDate === undefined
              ? {}
              : { published_date: publishedDate }),
          })),
        }
      : { kind: results.kind, sources: results.sources, text: results.text };
  },
  summary: "Searches the web: ranked pages with the part of each that answers.",
  surfaces: {
    script: { positional: [INPUT_PARAMS.query] },
    tool: {
      description: dedent`
    Search the web for current information. Returns ranked pages with the part of each page that answers the query, source URLs, and, when the backend has them, publication dates plus each page's lead image and site icon.

    A result's \`Lead image:\` and \`Site icon:\` are real URLs on the source's own CDN, so use them when a deliverable wants a picture of what a result describes. They are the only images available without opening the page, and the sites most worth illustrating are the ones most likely to refuse a fetch. Never assemble an image URL yourself from a pattern you see in one.

    Good for:
    - Discovering URLs before browser navigation \u2014 use this to find a product page, search result, or deep link rather than guessing or manually browsing
    - Finding top results for any query without opening a browser
    - Verifying facts or getting up-to-date data
    - Current events, recent news, technology updates
    - Any topic where recent information would improve your response

    Prefer this over navigating the browser manually when the goal is to discover URLs or find ranked/popular results for a topic.

    Results close with a \`Sources:\` list of \`[Title](URL)\`. Carry the ones you relied on into your reply, as links on what they describe or as a \`Sources:\` list of your own.
  `,
      execute: ({ chatId, input, model, sessionId, signal }) =>
        searchOutputs({ chatId, model, query: input.query, sessionId, signal }),
      readOnly: true,
      timeoutMs: () => ms("2 minutes"),
      toModelOutput: ({ output }) => {
        if (output.state === "failure") {
          return {
            type: "error-text",
            value: output.connectionDrops
              ? `${output.errorMessage} ${connectionDropLine(output.connectionDrops)}`
              : output.errorMessage,
          };
        }

        // Every stored part is replayed through here when a turn is rebuilt, and
        // parts are cast rather than parsed on the way out of the store, so a search
        // recorded by a build that shaped its results differently arrives typed as
        // today's without being it. Reading it back is what keeps that turn alive.
        const results = readWebSearchResults(output);
        if (!results) {
          return {
            type: "error-text",
            value: "This search's results could not be read.",
          };
        }

        const isExcerpts = results.kind === "excerpts";
        const budgeted = budgetSearchText(results);
        const sourcesText =
          results.sources.length > 0
            ? `\n\nSources:\n${results.sources.map((s) => `- ${s.title ? `[${s.title}](${s.url})` : s.url}`).join("\n")}`
            : "";
        const body = isExcerpts
          ? formatExcerpts(
              results.sources.map((source, index) => ({
                ...source,
                text: budgeted.texts[index] ?? "",
              })),
            )
          : (budgeted.texts[0] ?? "");

        // Our notes about what was cut come before the results, so the results
        // end the output and nothing of ours follows text a page wrote.
        const notes = [
          budgeted.clipped ? SHORTENING_NOTE : undefined,
          budgeted.droppedLines > 0
            ? boilerplateNote(budgeted.droppedLines)
            : undefined,
          isExcerpts ? EXCERPTS_PREAMBLE : SUMMARY_PREAMBLE,
        ].filter((note) => note !== undefined);

        return {
          type: "text",
          value: `${notes.join("\n\n")}\n\n${body}${sourcesText}`,
        };
      },
      name: "web_search",
      output: z.discriminatedUnion("state", [
        z.object({
          // Which backend served the search decides what a result even is, so the
          // two shapes stay distinct instead of collapsing into shared optional
          // fields that only one of them ever fills in.
          // Our endpoint refused the search for the account's plan, and another
          // search stood in (a basic one, or the model's own provider's): what
          // the platform said, recorded with the results it didn't keep back.
          platformRefusal: PlanRefusalSchema.optional(),
          results: z.discriminatedUnion("kind", [
            ExcerptResultsSchema,
            SummaryResultsSchema,
          ]),
          state: z.literal("success"),
        }),
        z.object({
          /** When this computer had no network connection while it ran. */
          connectionDrops: z.array(ConnectionDropSchema).optional(),
          errorMessage: z.string(),
          errorType: z.enum([
            "api-call",
            "invalid-query",
            "no-search-backend",
            "not-authenticated",
            "payment-required",
          ]),
          // Our endpoint refused the search for the account's plan, and the
          // search that stood in failed too: what the platform said, for the
          // chat to offer its way past.
          platformRefusal: PlanRefusalSchema.optional(),
          responseBody: z.string().optional(),
          state: z.literal("failure"),
        }),
      ]),
    },
  },
  text: ({ sources, text }) =>
    [
      text,
      ...sources.map((source) =>
        [
          source.title ? `[${source.title}](${source.url})` : source.url,
          source.text,
        ]
          .filter(Boolean)
          .join("\n"),
      ),
    ]
      .filter(Boolean)
      .join("\n\n"),
});

export const WebSearch = modelTool(webSearchCapability);

/** One search as the tool records it: the results, or why there are none. */
async function* searchOutputs({
  chatId,
  model,
  query,
  sessionId,
  signal,
}: {
  chatId: ChatId;
  model: AIGatewayModel.Type;
  query: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
}) {
  const input = { query };
  if (input.query.trim().toLowerCase() === PLACEHOLDER_QUERY) {
    yield ok({
      errorMessage: `No search was performed: "${input.query}" does not name anything to look for. Call ${TOOL_NAMES.webSearch} again with the question you actually want answered, or skip the call.`,
      errorType: "invalid-query" as const,
      state: "failure" as const,
    });
    return;
  }

  const startedAt = Date.now();
  for await (const result of webSearch({
    callingModel: model,
    configs: getWorkspaceConfig().getAIProviderConfigs(),
    prompt: input.query,
    sessionId,
    signal,
    chatId,
    workspaceConfig: getWorkspaceConfig(),
    workspaceServerURL: getWorkspaceServerURL(),
  })) {
    if (signal.aborted) {
      return;
    }

    if (result.isErr()) {
      const { refusal, ...failure } = result.error;
      const connectionDrops = dropsBetween(startedAt, Date.now());
      yield ok({
        ...(connectionDrops.length > 0 ? { connectionDrops } : {}),
        ...failure,
        ...(refusal && { platformRefusal: refusal }),
        state: "failure" as const,
      });
      return;
    }

    const results = result.value;
    const { platformRefusal } = results;
    yield ok({
      ...(platformRefusal && { platformRefusal }),
      results:
        results.kind === "excerpts"
          ? { kind: results.kind, sources: results.sources }
          : {
              kind: results.kind,
              modelId: results.modelId,
              modelIdServed: results.modelIdServed,
              sources: results.sources,
              text: results.text,
              usage: results.usage,
              provider: {
                displayName: results.provider.displayName,
                id: results.provider.id,
                type: results.provider.type,
              },
            },
      state: "success" as const,
    });
  }
}

/**
 * How many of one search's results must carry a line before its later copies
 * are treated as page furniture rather than as content.
 *
 * A `site:`-scoped search returns six renderings of one template, so the same
 * nav items, buttons and cross-sell blocks arrive six times and are charged for
 * six times. Measured over a real session's eleven searches, dropping the
 * repeats recovers 13.4% of retrieved characters at a threshold of two,
 * 9.9% at three and 6.9% at four; on the worst single search, all
 * single-domain, it is 39/37/36%, and on the diverse searches in the same
 * session it is under 1% at every threshold.
 *
 * Three is where the rule stops needing judgment. Two pages sharing a line is
 * ordinary -- a quoted price, a shared headline, a spec both list -- and
 * dropping one of those loses evidence to save a tenth of a percent. Three
 * independent pages carrying a byte-identical line is a template, and the
 * threshold buys three quarters of what the greediest one would.
 */
const SHARED_LINE_SOURCES = 3;

/**
 * Share the text budget across whatever this search returned.
 *
 * Excerpts compete with each other so that one long first result cannot erase
 * the five behind it; a summary is one piece of text and simply gets the whole
 * budget. Either way the cut point is marked in place, because a clipped result
 * the model reads as complete is worse than one it knows to follow up on.
 *
 * An excerpt an earlier search already showed (`sameAs`) is sent as a pointer
 * to it. It still counts against the budget at its full length, so the rest
 * are shortened as they would be beside it and the saving is the excerpt's
 * whole share, and it takes no part in the boilerplate pass, whose first
 * carrier of a line must be an excerpt that is actually shown.
 */
function budgetSearchText(results: BudgetedSearch) {
  const sameAs =
    results.kind === "excerpts"
      ? results.sources.map((source) => source.sameAs)
      : [];
  const { droppedLines, texts } =
    results.kind === "excerpts"
      ? dropSharedBoilerplateFromShown(results.sources)
      : { droppedLines: 0, texts: [results.text] };
  const lengths = texts.map((text) => text.length);
  const originalCharacters = lengths.reduce(
    (total, length) => total + length,
    0,
  );

  if (originalCharacters <= SEARCH_TEXT_BUDGET) {
    return {
      clipped: false,
      droppedLines,
      originalCharacters,
      retainedCharacters: originalCharacters,
      texts: texts.map((text, index) => sameExcerptText(sameAs[index]) ?? text),
    };
  }

  const allowances = allocateFairShare(lengths, SEARCH_TEXT_BUDGET);
  let retainedCharacters = 0;
  let clipped = false;

  const shortened = texts.map((text, index) => {
    const pointer = sameExcerptText(sameAs[index]);
    if (pointer !== undefined) {
      return pointer;
    }
    const kept = truncateWithoutSplitting(text, allowances[index] ?? 0);
    retainedCharacters += kept.length;
    if (kept.length === text.length) {
      return text;
    }
    clipped = true;
    return `${kept}\n\n[Shortened: ${kept.length} of ${text.length} characters shown.]`;
  });

  return {
    clipped,
    droppedLines,
    originalCharacters,
    retainedCharacters,
    texts: shortened,
  };
}

/** What an excerpt an earlier search showed is sent as. */
function sameExcerptText(
  sameAs: z.output<typeof SameExcerptSchema> | undefined,
): string | undefined {
  return sameAs === undefined
    ? undefined
    : `[Same excerpt as result ${sameAs.position} of the ${TOOL_NAMES.webSearch} for ${JSON.stringify(sameAs.query)}.]`;
}

/**
 * The boilerplate pass over the sources that are shown, with each repeat's
 * own text left where it was.
 */
function dropSharedBoilerplateFromShown(
  sources: readonly { sameAs?: unknown; text: string }[],
): { droppedLines: number; texts: string[] } {
  const shown = sources.filter((source) => source.sameAs === undefined);
  const { droppedLines, texts } = dropSharedBoilerplate(
    shown.map((source) => source.text),
  );
  let next = 0;
  return {
    droppedLines,
    texts: sources.map((source) =>
      source.sameAs === undefined ? (texts[next++] ?? "") : source.text,
    ),
  };
}

/**
 * Drop lines that repeat across this search's results, after their first.
 *
 * Runs before the budget rather than after, so the characters it reclaims are
 * redistributed to the text that survives instead of simply being cut later.
 */
function dropSharedBoilerplate(texts: readonly string[]): {
  droppedLines: number;
  texts: string[];
} {
  if (texts.length < SHARED_LINE_SOURCES) {
    return { droppedLines: 0, texts: [...texts] };
  }

  const sourcesPerLine = new Map<string, number>();
  for (const text of texts) {
    // Per source, not per occurrence: a line ten times down one page is that
    // page's own repetition and is not evidence of a shared template.
    for (const line of new Set(splitLines(text))) {
      sourcesPerLine.set(line, (sourcesPerLine.get(line) ?? 0) + 1);
    }
  }

  const seen = new Set<string>();
  let droppedLines = 0;
  const kept = texts.map((text) =>
    text
      .split("\n")
      .filter((line) => {
        const key = line.trim();
        if (
          key === "" ||
          (sourcesPerLine.get(key) ?? 0) < SHARED_LINE_SOURCES
        ) {
          return true;
        }
        if (seen.has(key)) {
          droppedLines++;
          return false;
        }
        seen.add(key);
        return true;
      })
      .join("\n"),
  );

  return { droppedLines, texts: kept };
}

function formatExcerpts(
  sources: z.output<typeof ExcerptResultsSchema>["sources"],
) {
  return sources
    .map((source, index) => {
      const metadata = [
        source.publishedDate
          ? `Published or updated: ${source.publishedDate}`
          : undefined,
        source.author ? `Author: ${source.author}` : undefined,
        source.image ? `Lead image: ${source.image}` : undefined,
        source.favicon ? `Site icon: ${source.favicon}` : undefined,
      ].filter((value): value is string => value !== undefined);

      return [
        `### ${index + 1}. ${source.title ?? "Untitled result"}`,
        metadata.join("\n"),
        source.text.trim(),
      ]
        .filter(Boolean)
        .join("\n\n");
    })
    .join("\n\n");
}

function splitLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}
