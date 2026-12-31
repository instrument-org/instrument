import { type LanguageModelV4Source } from "@ai-sdk/provider";
import {
  type AIGatewayModel,
  type AIGatewayProviderConfig,
  CLIENT_SESSION_ID_HEADER,
  getWebSearchModel,
  namesSameModel,
} from "@instrument-org/ai-gateway";
import { APP_NAME, OUR_MODELS } from "@instrument-org/shared";
import {
  APICallError,
  type LanguageModelUsage,
  streamText,
  type ToolSet,
} from "ai";
import { err, ok, type Result } from "neverthrow";
import { dedent } from "radashi";
import { z } from "zod";

import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import {
  type PlatformSearchRefusal,
  type WebSearchResult,
} from "../schemas/web-search";
import { activityTelemetry, recordActivity } from "./activity/record";
import { TypedError } from "./errors";
import { getCurrentDate } from "./get-current-date";
import { cacheSessionFor } from "./fork-cache-session";
import { searchKeyless } from "./keyless-web-search";
import { report } from "./reporter";
import { workspacePlaces } from "./workspace-places";
import { type HostedFeatures } from "./hosted-features";
import { type ModelAccess } from "./model-access/model-access";

export interface WebSearchFailure {
  errorMessage: string;
  errorType:
    | "api-call"
    | "no-search-backend"
    | "not-authenticated"
    | "payment-required";
  /** The platform refused the search for the account's plan. */
  refusal?: PlatformSearchRefusal;
  responseBody?: string;
}

// Failures the user has to resolve. Falling back on these would spend the same
// credits down the other path, fail the same way, and bury the reason under
// twice the wait, so they surface instead.
const USER_ACTIONABLE = new Set<WebSearchFailure["errorType"]>([
  "not-authenticated",
  "payment-required",
]);

// Our search endpoint answers a burst with a rate limit that clears almost at
// once. One short retry usually gets it back rather than moving the rest of
// the task to the fallback.
const RETRY_DELAY_MS = 250;

/**
 * The backends return genuinely different things, so they stay separate all the
 * way out to the UI rather than being flattened into one shape: our search
 * endpoint and a ChatGPT account return verbatim excerpts of the pages they
 * ranked, while any other provider's search-capable model returns prose it
 * wrote about the pages it read.
 */
export type WebSearchResults =
  | {
      kind: "excerpts";
      /**
       * Set when our endpoint refused the search for the account's plan and
       * a basic search stood in: what the platform said.
       */
      platformRefusal?: PlatformSearchRefusal;
      sources: WebSearchResult[];
    }
  | {
      kind: "summary";
      modelId: string;
      /**
       * What the provider reports having served, when that is a different model
       * from the one the search was routed to. The search model is picked for
       * the user rather than by them, so which one actually answered is the
       * only way to attribute a search after the fact.
       */
      modelIdServed?: string;
      /**
       * Set when our endpoint, asked first for a model on the person's own
       * provider, refused the search for the account's plan and the
       * provider's search stood in: what the platform said.
       */
      platformRefusal?: PlatformSearchRefusal;
      provider: AIGatewayProviderConfig.Type;
      sources: WebSearchSource[];
      text: string;
      usage: {
        inputTokens: number | undefined;
        outputTokens: number | undefined;
        totalTokens: number | undefined;
      };
    };

interface WebSearchSource {
  title?: string;
  url: string;
}

const emptyUsage: Extract<WebSearchResults, { kind: "summary" }>["usage"] = {
  inputTokens: undefined,
  outputTokens: undefined,
  totalTokens: undefined,
};

/** What finding a model to search with reads: the connections, and the models each has. */
type SearchModels = Pick<ModelAccess, "getAIProviderConfigs" | "modelCache">;

export async function* webSearch({
  callingModel,
  hosted,
  models,
  prompt,
  sessionId,
  signal,
  chatId,
  gatewayFetch,
}: {
  callingModel: AIGatewayModel.Type;
  hosted: Pick<HostedFeatures, "isPlatformSearchForEveryModel" | "webSearch">;
  models: SearchModels;
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  /** The chat searching, which its record of model requests files the search under. */
  chatId: ChatId;
  gatewayFetch: typeof globalThis.fetch;
}): AsyncGenerator<Result<WebSearchResults, WebSearchFailure>> {
  const ours = callingModel.params.provider === OUR_MODELS.providerType;
  // A model on our provider searches through our endpoint first. So does a
  // model on the person's own provider (a Claude or Grok plan, or a key)
  // while the platform offers its search to every model: signed in, the
  // platform's switch on, and search available, as it last said. Otherwise
  // that model searches through its provider, which needs no second API key
  // from them. Nothing waits on a status read: unknown is provider search.
  //
  // A model on a ChatGPT plan always searches through that account, whose
  // search returns the pages it found, as ours does. Claude and Grok models
  // search with their provider's own tool in a turn (`turn-request.ts`), so
  // only a search their scripts run reaches here.
  let platformAttempt: Result<WebSearchResults, WebSearchFailure> | undefined;
  if (
    ours ||
    (callingModel.params.provider !== "chatgpt-account" &&
      hosted.isPlatformSearchForEveryModel?.() === true)
  ) {
    platformAttempt = await searchWithPlatform({
      prompt,
      sessionId,
      signal,
      chatId,
      hosted,
    });
    if (
      platformAttempt.isOk() ||
      (ours && USER_ACTIONABLE.has(platformAttempt.error.errorType))
    ) {
      yield platformAttempt;
      return;
    }
  }
  // A model on our provider has no search of its own to fall back to, since
  // the gateway forwards no search tool, so a failed endpoint falls
  // back to the keyless search, which reads real pages.
  if (ours) {
    yield await searchWithKeyless({ prompt, signal });
    return;
  }

  // A model of the person's own falls back on any failure, a refusal for the
  // plan included, since its provider's search needs nothing from the
  // account; the refusal goes along so the chat can say why.
  const platformRefusal = platformAttempt?.isErr()
    ? platformAttempt.error.refusal
    : undefined;

  // Reached because the model runs on the person's own provider. The user
  // asked for a search, so run one on the provider rather than hand back an
  // error; the result names its own kind, so nothing downstream is told it
  // got excerpts.
  for await (const result of searchWithProviderModel({
    callingModel,
    models,
    prompt,
    sessionId,
    signal,
    chatId,
    gatewayFetch,
  })) {
    // A provider with no search of its own (an OpenAI-compatible endpoint, say)
    // leaves ours as the only backend, which beats the agent's alternative of
    // minutes of fetching pages by hand.
    if (result.isErr() && result.error.errorType === "no-search-backend") {
      const platformResult =
        platformAttempt ??
        (await searchWithPlatform({
          prompt,
          sessionId,
          signal,
          chatId,
          hosted,
        }));
      // A signed-out user cannot reach our endpoint, so a keyless search gives
      // them a working lookup; signing in is what gets them ours. The same
      // goes for an account whose plan our endpoint refuses (the free
      // allowance spent), and the result or the failure says so.
      const refusal = platformResult.isErr()
        ? platformResult.error.refusal
        : undefined;
      if (refusal) {
        yield (await searchWithKeyless({ prompt, refusal, signal })).map(
          (results) => ({ ...results, platformRefusal: refusal }),
        );
        return;
      }
      yield platformResult.isErr() &&
      platformResult.error.errorType === "not-authenticated"
        ? await searchWithKeyless({ prompt, signal })
        : platformResult;
      return;
    }
    yield platformRefusal
      ? result.map((results) => ({ ...results, platformRefusal }))
      : result;
  }
}

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

// Perplexity's tool output is not part of any provider contract the SDK types,
// so it is parsed here. Entries missing a field are dropped rather than failing
// the whole result set: a partial list of sources is still worth showing.
const PerplexityResultSchema = z.object({
  snippet: z.string(),
  title: z.string(),
  url: z.string(),
});

const PerplexityOutputSchema = z.object({
  results: z.array(z.unknown()),
});

function getPerplexityResults(output: unknown) {
  const parsed = PerplexityOutputSchema.safeParse(output);
  if (!parsed.success) {
    return [];
  }

  return parsed.data.results
    .map((result) => PerplexityResultSchema.safeParse(result))
    .filter((result) => result.success)
    .map((result) => result.data);
}

/** What a search on our endpoint is recorded as having asked for. */
const PLATFORM_SEARCH_MODEL = "instrument/search";

async function requestPlatformSearch({
  prompt,
  sessionId,
  signal,
  chatId,
  hosted,
}: {
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  chatId: ChatId;
  hosted: Pick<HostedFeatures, "webSearch">;
}): Promise<Result<WebSearchResults, WebSearchFailure>> {
  const startedAt = Date.now();
  const chatSession = cacheSessionFor({ chatId, sessionId });
  const response = await hosted.webSearch({
    ahead: chatSession === sessionId,
    input: { query: prompt },
    sessionId: chatSession,
    signal,
  });
  // Our endpoint is reached by its own request (`platformWebSearch`), not
  // through the model proxy or the AI SDK, so it is recorded here.
  recordActivity(
    {
      connection: {
        id: OUR_MODELS.providerType,
        type: OUR_MODELS.providerType,
      },
      kind: "search",
      purpose: "web-search",
      chatId,
      sessionId,
    },
    {
      durationMs: Date.now() - startedAt,
      error: response.ok ? null : response.errorMessage,
      modelRequested: PLATFORM_SEARCH_MODEL,
      startedAt,
      status: response.ok ? "finished" : signal.aborted ? "stopped" : "failed",
    },
  );

  if (!response.ok) {
    return err({
      errorMessage: response.errorMessage,
      // Keep the reasons the user can act on distinct from a generic failure:
      // it is what decides whether this falls back or surfaces.
      errorType:
        response.errorType === "request-failed"
          ? "api-call"
          : response.errorType,
      ...(response.refusal && { refusal: response.refusal }),
      responseBody: response.responseBody,
    });
  }

  return ok({
    kind: "excerpts",
    sources: response.data.results,
  });
}

function searchSystemPrompt() {
  const today = getCurrentDate().toLocaleDateString("en-US", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  // One search and a short reply are what keep this a lookup. Left to itself a
  // search model searches two or three times and writes up to 650 words, which
  // measured at two to three times the latency of this prompt on the ChatGPT
  // plan and on OpenRouter with no loss of the facts, dates, or sources; the
  // agent asking can search again or fetch a page when it needs more.
  return dedent`
    You look up a query on the web now and report what you find. Today is ${today}. Never answer from memory.

    - Search once. Search again only when the first results miss the query entirely; a proper noun that matches nothing may be misspelled or misheard, so search the closest real name and say which name you searched.
    - Reply in at most 150 words: the facts that answer the query, each attributed to the page it came from, with the date the page shows when it shows one. Keep the source's own wording for names, numbers, prices, versions, and dates.
    - Leave out anything you did not find. When results disagree, or the query turns on something you could not confirm, say so plainly.
  `;
}

async function searchWithPlatform(args: {
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  chatId: ChatId;
  hosted: Pick<HostedFeatures, "webSearch">;
}): Promise<Result<WebSearchResults, WebSearchFailure>> {
  const first = await requestPlatformSearch(args);

  // A refusal for the account's plan answers the same a moment later.
  if (
    first.isOk() ||
    USER_ACTIONABLE.has(first.error.errorType) ||
    first.error.refusal
  ) {
    return first;
  }

  await delay(RETRY_DELAY_MS, args.signal);
  return args.signal.aborted ? first : requestPlatformSearch(args);
}

/**
 * A search on the keyless backend, for someone our endpoint can't serve.
 * `refusal` is what our endpoint said when it refused the account's plan:
 * the person is signed in, so a failure carries it rather than offering a
 * sign-in.
 */
async function searchWithKeyless({
  prompt,
  refusal,
  signal,
}: {
  prompt: string;
  refusal?: PlatformSearchRefusal;
  signal: AbortSignal;
}): Promise<Result<WebSearchResults, WebSearchFailure>> {
  const result = await searchKeyless({
    appVersion: workspacePlaces().appVersion,
    query: prompt,
    signal,
  });
  return result
    .map((sources) => ({
      costDollars: 0,
      kind: "excerpts" as const,
      sources,
    }))
    .mapErr((message) =>
      refusal
        ? {
            errorMessage: `${message} Try again in a moment.`,
            errorType: "api-call" as const,
            refusal,
          }
        : {
            errorMessage: `${message} Try again in a moment, or sign in to ${APP_NAME} to search the web.`,
            // Signing in is the lasting fix, so the failure offers it.
            errorType: "not-authenticated" as const,
          },
    );
}

async function* searchWithProviderModel({
  callingModel,
  models,
  prompt,
  sessionId,
  signal,
  chatId,
  gatewayFetch,
}: {
  callingModel: AIGatewayModel.Type;
  models: SearchModels;
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  chatId: ChatId;
  gatewayFetch: typeof globalThis.fetch;
}): AsyncGenerator<Result<WebSearchResults, WebSearchFailure>> {
  const modelResult = await getWebSearchModel({
    callingModel,
    configs: models.getAIProviderConfigs(),
    modelCache: models.modelCache,
    gatewayFetch,
  });

  const [resolved, modelError] = modelResult.toTuple();

  if (modelError) {
    yield err({
      errorMessage: modelError.message,
      errorType: "no-search-backend",
    });
    return;
  }

  const { config, model, pageSearch, providerOptions, tools } = resolved;
  // A search runs inside a turn, so it groups with the turn that asked for it.
  const headers = { [CLIENT_SESSION_ID_HEADER]: sessionId };
  const activityCall = {
    connection: config,
    kind: "search",
    purpose: "web-search",
    chatId,
    sessionId,
  } as const;

  if (pageSearch) {
    try {
      const { pagesIn, ...options } = pageSearch;
      const pages = await firstPages(
        streamText({
          ...options,
          abortSignal: signal,
          headers,
          include: { rawChunks: true },
          model,
          prompt,
          telemetry: activityTelemetry(activityCall),
          tools,
        }),
        pagesIn,
      );
      if (signal.aborted) {
        return;
      }
      if (pages) {
        yield ok({ kind: "excerpts", sources: pages });
        return;
      }
      // The search ended without its pages, so the model's summary stands in.
      report(
        new TypedError.ProviderLimitation(
          `A search on ${config.type} returned no list of pages`,
        ),
      );
    } catch (error) {
      yield searchFailure(error);
      return;
    }
  }

  const sources: WebSearchSource[] = [];
  // Retrieved snippets and the model's own prose accumulate separately so a
  // second search cannot discard what an earlier one returned.
  const snippets: string[] = [];
  let generatedText = "";
  let usage = emptyUsage;

  let modelIdServed: string | undefined;

  const currentResult = () =>
    ok({
      kind: "summary" as const,
      modelId: model.modelId,
      modelIdServed,
      provider: config,
      sources,
      text: [...snippets, generatedText]
        .filter((part) => part !== "")
        .join("\n\n"),
      usage,
    });

  try {
    const textResult = streamText({
      abortSignal: signal,
      headers,
      instructions: searchSystemPrompt(),
      model,
      prompt,
      providerOptions,
      telemetry: activityTelemetry(activityCall),
      tools,
    });

    for await (const part of textResult.stream) {
      // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- the AI SDK's stream parts; a search answer is made only of the ones named here
      switch (part.type) {
        case "abort": {
          return;
        }
        case "error": {
          throw part.error;
        }
        case "finish": {
          usage = usageFrom(part.totalUsage);
          yield currentResult();
          break;
        }
        case "finish-step": {
          // Same rule as an agent turn: the SDK seeds this with the id we sent
          // and only overwrites it when the provider reports one, so only a
          // difference can have come from the provider.
          if (!namesSameModel(model.modelId, part.response.modelId)) {
            modelIdServed = part.response.modelId;
          }
          break;
        }
        case "source": {
          const source = urlSource(part);
          if (source) {
            sources.push(source);
            yield currentResult();
          }
          break;
        }
        case "text-delta": {
          generatedText += part.text;
          yield currentResult();
          break;
        }
        case "tool-result": {
          if (part.toolName !== "perplexity_search") {
            break;
          }

          const perplexityResults = getPerplexityResults(part.output);
          if (perplexityResults.length === 0) {
            break;
          }

          snippets.push(...perplexityResults.map((r) => r.snippet));
          sources.push(
            ...perplexityResults.map((r) => ({ title: r.title, url: r.url })),
          );
          yield currentResult();
          break;
        }
        default: {
          // The rest of what a stream says is not part of an answer.
          break;
        }
      }
    }
  } catch (error) {
    yield searchFailure(error);
  }
}

/**
 * The pages found by the first search in a stream that found any, as soon as it
 * ends. The rest of the reply is read behind the caller, so the request still
 * finishes and records what it used. An empty list when every search found
 * nothing, and undefined when none said what it found.
 */
async function firstPages(
  result: Pick<
    ReturnType<typeof streamText<ToolSet>>,
    "consumeStream" | "stream"
  >,
  pagesIn: (event: unknown) => undefined | WebSearchResult[],
): Promise<undefined | WebSearchResult[]> {
  let found: undefined | WebSearchResult[];
  for await (const part of result.stream) {
    if (part.type === "error") {
      throw part.error;
    }
    found = (part.type === "raw" ? pagesIn(part.rawValue) : undefined) ?? found;
    if (found && found.length > 0) {
      void result.consumeStream();
      return found;
    }
  }
  return found;
}

function searchFailure(error: unknown): Result<never, WebSearchFailure> {
  const message = `Failed to perform web search: ${error instanceof Error ? error.message : "Unknown error"}`;
  const responseBody = APICallError.isInstance(error)
    ? error.responseBody
    : undefined;
  report(new TypedError.APICall(message, { cause: error, responseBody }));
  return err({ errorMessage: message, errorType: "api-call", responseBody });
}

function urlSource(source: LanguageModelV4Source): undefined | WebSearchSource {
  return source.sourceType === "url"
    ? { title: source.title, url: source.url }
    : undefined;
}

function usageFrom(usage: LanguageModelUsage) {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    totalTokens: usage.totalTokens,
  };
}
