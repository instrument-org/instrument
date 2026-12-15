import { type LanguageModelV4Source } from "@ai-sdk/provider";
import {
  type AIGatewayModel,
  type AIGatewayProviderConfig,
  getWebSearchModel,
  namesSameModel,
} from "@instrument-org/ai-gateway";
import {
  APP_NAME,
  OUR_MODELS,
  type WorkspaceServerURL,
} from "@instrument-org/shared";
import { APICallError, type LanguageModelUsage, streamText } from "ai";
import { err, ok, type Result } from "neverthrow";
import { dedent } from "radashi";
import { z } from "zod";

import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import {
  type PlatformSearchRefusal,
  type WebSearchResult,
} from "../schemas/web-search";
import { type WorkspaceConfig } from "../types";
import { sessionIdHeader, sessionNamedOutside } from "./session-id-header";
import { activityTelemetry, recordActivity } from "./activity/record";
import { TypedError } from "./errors";
import { getCurrentDate } from "./get-current-date";
import { cacheSessionFor } from "./fork-cache-session";
import { searchKeyless } from "./keyless-web-search";

export interface WebSearchFailure {
  errorMessage: string;
  errorType:
    | "api-call"
    | "no-search-backend"
    | "not-authenticated"
    | "payment-required";
  /**
   * Our endpoint turned the search away because too many of the user's
   * requests were running at once, or ran in the last minute. It clears as
   * they end.
   */
  busy?: boolean;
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

// Waits before asking our endpoint again after it said the user has too many
// requests running, about four seconds in all. Each is stretched by up to half
// again at random, so the searches of one batch do not all ask at once.
const BUSY_RETRY_DELAYS_MS = [500, 1000, 2000];

// The codes our endpoint answers a busy user with, in `{ error: { code } }`.
const BusyResponseSchema = z.object({
  error: z.object({
    code: z.enum(["concurrency-limit", "rate-limit-exceeded"]),
  }),
});

function isBusyResponse(body: string | undefined) {
  if (!body) {
    return false;
  }
  try {
    return BusyResponseSchema.safeParse(JSON.parse(body)).success;
  } catch {
    return false;
  }
}

/**
 * The two backends return genuinely different things, so they stay separate all
 * the way out to the UI rather than being flattened into one shape: our search
 * endpoint returns verbatim excerpts of the pages it ranked, while a provider's
 * search-capable model returns prose it wrote about the pages it read.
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

export async function* webSearch({
  callingModel,
  configs,
  prompt,
  sessionId,
  signal,
  chatId,
  workspaceConfig,
  workspaceServerURL,
}: {
  callingModel: AIGatewayModel.Type;
  configs: AIGatewayProviderConfig.Type[];
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  /** The chat searching, which its record of model requests files the search under. */
  chatId: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceServerURL: WorkspaceServerURL;
}): AsyncGenerator<Result<WebSearchResults, WebSearchFailure>> {
  const ours = callingModel.params.provider === OUR_MODELS.providerType;
  // A model on our provider searches through our endpoint first. So does a
  // model on the person's own provider (a ChatGPT, Claude or Grok plan, or a
  // key) while the platform offers its search to every model: signed in, the
  // platform's switch on, and search available, as it last said. Otherwise
  // that model searches through its provider, which needs no second API key
  // from them. Nothing waits on a status read: unknown is provider search.
  let platformAttempt: Result<WebSearchResults, WebSearchFailure> | undefined;
  if (ours || workspaceConfig.isPlatformSearchForEveryModel?.() === true) {
    platformAttempt = await searchWithPlatform({
      prompt,
      sessionId,
      signal,
      chatId,
      // The fallback for a model on our provider runs through the same
      // gateway and limits, so it waits for our endpoint first; a model on
      // the person's own provider falls back to a backend that is not busy.
      waitWhenBusy: ours,
      workspaceConfig,
    });
    if (
      platformAttempt.isOk() ||
      (ours && USER_ACTIONABLE.has(platformAttempt.error.errorType))
    ) {
      yield platformAttempt;
      return;
    }
  }
  // A model of the person's own falls back on any failure, a refusal for the
  // plan included, since its provider's search needs nothing from the
  // account; the refusal goes along so the chat can say why.
  const platformRefusal = platformAttempt?.isErr()
    ? platformAttempt.error.refusal
    : undefined;

  // Reached because the model runs on the person's own provider, or because
  // our endpoint is rate limited, switched off, refused, or down. The user
  // asked for a search, so run one on the provider rather than hand back an
  // error; the result names its own kind, so nothing downstream is told it
  // got excerpts.
  for await (const result of searchWithProviderModel({
    callingModel,
    configs,
    // On our provider the fallback meets the same limits that refused the
    // search, so the SDK's own retries would only add to the load.
    maxRetries:
      ours && platformAttempt?.isErr() && platformAttempt.error.busy
        ? 0
        : undefined,
    prompt,
    sessionId,
    signal,
    chatId,
    workspaceConfig,
    workspaceServerURL,
  })) {
    // A provider with no search of its own (an OpenAI-compatible endpoint, say)
    // leaves ours as the only backend, which beats the agent's alternative of
    // minutes of fetching pages by hand.
    if (
      result.isErr() &&
      result.error.errorType === "no-search-backend" &&
      !ours
    ) {
      const platformResult =
        platformAttempt ??
        (await searchWithPlatform({
          prompt,
          sessionId,
          signal,
          chatId,
          waitWhenBusy: true,
          workspaceConfig,
        }));
      // A signed-out user cannot reach our endpoint, so a keyless search gives
      // them a working lookup; signing in is what gets them ours. The same
      // goes for an account whose plan our endpoint refuses (the free
      // allowance spent), and the result or the failure says so.
      const refusal = platformResult.isErr()
        ? platformResult.error.refusal
        : undefined;
      if (refusal) {
        yield (
          await searchWithKeyless({ prompt, refusal, signal, workspaceConfig })
        ).map((results) => ({ ...results, platformRefusal: refusal }));
        return;
      }
      yield platformResult.isErr() &&
      platformResult.error.errorType === "not-authenticated"
        ? await searchWithKeyless({ prompt, signal, workspaceConfig })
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
  workspaceConfig,
}: {
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  chatId: ChatId;
  workspaceConfig: WorkspaceConfig;
}): Promise<Result<WebSearchResults, WebSearchFailure>> {
  const startedAt = Date.now();
  const response = await workspaceConfig.webSearch({
    input: { query: prompt },
    sessionId: sessionNamedOutside(
      chatId,
      cacheSessionFor({ chatId, sessionId }),
    ),
    signal,
  });
  // Our endpoint is reached from the app's main process rather than through
  // the model proxy or the AI SDK, so it is recorded here.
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
      ...(isBusyResponse(response.responseBody) && { busy: true }),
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
  /** Ask again over a few seconds when the endpoint says the user is busy. */
  waitWhenBusy: boolean;
  workspaceConfig: WorkspaceConfig;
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

  if (first.error.busy) {
    if (!args.waitWhenBusy) {
      return first;
    }
    let latest: Result<WebSearchResults, WebSearchFailure> = first;
    for (const ms of BUSY_RETRY_DELAYS_MS) {
      await delay(ms * (1 + Math.random() / 2), args.signal);
      if (args.signal.aborted) {
        return latest;
      }
      latest = await requestPlatformSearch(args);
      if (latest.isOk() || !latest.error.busy) {
        return latest;
      }
    }
    return latest;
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
  workspaceConfig,
}: {
  prompt: string;
  refusal?: PlatformSearchRefusal;
  signal: AbortSignal;
  workspaceConfig: WorkspaceConfig;
}): Promise<Result<WebSearchResults, WebSearchFailure>> {
  const result = await searchKeyless({
    appVersion: workspaceConfig.appVersion,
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
  configs,
  maxRetries,
  prompt,
  sessionId,
  signal,
  chatId,
  workspaceConfig,
  workspaceServerURL,
}: {
  callingModel: AIGatewayModel.Type;
  configs: AIGatewayProviderConfig.Type[];
  /** The SDK's retries of the search request; its default when undefined. */
  maxRetries?: number;
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  chatId: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceServerURL: WorkspaceServerURL;
}): AsyncGenerator<Result<WebSearchResults, WebSearchFailure>> {
  const modelResult = await getWebSearchModel({
    callingModel,
    configs,
    modelCache: workspaceConfig.modelCache,
    workspaceServerURL,
  });

  const [resolved, modelError] = modelResult.toTuple();

  if (modelError) {
    yield err({
      errorMessage: modelError.message,
      errorType: "no-search-backend",
    });
    return;
  }

  const { config, model, providerOptions, tools } = resolved;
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
      // A search runs inside a turn, so it groups with the turn that asked for it.
      headers: sessionIdHeader(chatId, sessionId),
      instructions: searchSystemPrompt(),
      maxRetries,
      model,
      prompt,
      providerOptions,
      telemetry: activityTelemetry({
        connection: config,
        kind: "search",
        purpose: "web-search",
        chatId,
        sessionId,
      }),
      tools,
    });

    for await (const part of textResult.stream) {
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
  } catch (generationError) {
    const message = `Failed to perform web search: ${generationError instanceof Error ? generationError.message : "Unknown error"}`;
    const responseBody = APICallError.isInstance(generationError)
      ? generationError.responseBody
      : undefined;
    workspaceConfig.captureException(
      new TypedError.APICall(message, {
        cause: generationError,
        responseBody,
      }),
    );
    yield err({ errorMessage: message, errorType: "api-call", responseBody });
  }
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
