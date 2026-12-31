import { type LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import { aiGatewayFetch } from "../logic/ai-gateway-fetch";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { type WebSearchClient } from "../schemas/web-search";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { webSearch } from "./web-search";
import { type WorkspaceServices } from "./workspace-services";

function perplexityResult({
  results,
  toolCallId,
}: {
  results: { snippet: string; title: string; url: string }[];
  toolCallId: string;
}): LanguageModelV4StreamPart {
  return {
    result: { results },
    toolCallId,
    toolName: "perplexity_search",
    type: "tool-result",
  };
}

function textDelta(delta: string): LanguageModelV4StreamPart[] {
  return [
    { id: "1", type: "text-start" },
    { delta, id: "1", type: "text-delta" },
    { id: "1", type: "text-end" },
  ];
}

const finishPart: LanguageModelV4StreamPart = {
  finishReason: { raw: "stop", unified: "stop" },
  type: "finish",
  usage: {
    inputTokens: {
      cacheRead: undefined,
      cacheWrite: undefined,
      noCache: undefined,
      total: 10,
    },
    outputTokens: { reasoning: undefined, text: undefined, total: 20 },
  },
};

/**
 * Every result of one search, its waits (the retry after a rate limit) run
 * on a fake clock so none takes real time.
 */
async function collect(
  callingModel: AIGatewayModel.Type,
  { hosted, models }: Pick<WorkspaceServices, "hosted" | "models">,
) {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let done = false;
    const searched = (async () => {
      const results = [];
      for await (const result of webSearch({
        callingModel,
        chatId: ChatIdSchema.parse("search"),
        hosted,
        models,
        prompt: "what changed recently",
        sessionId: StoreId.newSessionId(),
        signal: new AbortController().signal,
        gatewayFetch: aiGatewayFetch,
      })) {
        results.push(result);
      }
      return results;
    })().finally(() => {
      done = true;
    });
    while (!done) {
      await vi.advanceTimersByTimeAsync(50);
    }
    return await searched;
  } finally {
    vi.useRealTimers();
  }
}

const rejectingWebSearchClient: WebSearchClient = () => {
  throw new Error("The platform search endpoint must not be called");
};

/** What our endpoint looks like when it is rate limited, off, or down. */
const unavailable = {
  errorMessage: "Web search failed with status 429.",
  errorType: "request-failed" as const,
  ok: false as const,
};

/** Stands in where the provider path must not be reached. */
function neverCalledSearchModel() {
  return new MockLanguageModelV4({
    doStream: () => {
      throw new Error("The provider search model must not be called");
    },
  });
}

/** A model on a key the user brought, which searches through that provider. */
async function runProviderSearch(chunks: LanguageModelV4StreamPart[]) {
  const model = createMockAIGatewayModel({ provider: "openrouter" });
  const searchModel = new MockLanguageModelV4({
    doStream: () =>
      Promise.resolve({
        stream: simulateReadableStream({ chunks: [...chunks, finishPart] }),
      }),
  });

  const { services } = createMockChatConfig(
    ChatIdSchema.parse("2026-07-27-web-search-provider"),
    {
      model,
      webSearch: rejectingWebSearchClient,
      webSearchModel: { model: searchModel },
    },
  );

  const results = await collect(model, services);
  const last = results.at(-1);
  if (!last || last.isErr()) {
    throw new Error(
      `Expected a successful search, got ${JSON.stringify(last)}`,
    );
  }
  if (last.value.kind !== "summary") {
    throw new Error(`Expected a summary, got ${last.value.kind}`);
  }

  return { searchModel, value: last.value };
}

describe("webSearch", () => {
  // The search model is picked by a priority list rather than by the user, so
  // which one actually answered is the only way to attribute a search later.
  describe("the model that ran the search", () => {
    it("records the served model when the provider names a different one", async () => {
      const { value } = await runProviderSearch([
        { modelId: "perplexity/sonar-pro", type: "response-metadata" },
        { id: "1", type: "text-start" },
        { delta: "An answer.", id: "1", type: "text-delta" },
        { id: "1", type: "text-end" },
      ]);

      expect(value.modelIdServed).toBe("perplexity/sonar-pro");
    });

    it("records nothing when the provider names the model it was given", async () => {
      const { value } = await runProviderSearch([
        { id: "1", type: "text-start" },
        { delta: "An answer.", id: "1", type: "text-delta" },
        { id: "1", type: "text-end" },
      ]);

      expect(value.modelIdServed).toBeUndefined();
    });
  });

  describe("a model on the user's own key", () => {
    it("keeps snippets from every search alongside the model's prose", async () => {
      const { value } = await runProviderSearch([
        perplexityResult({
          results: [
            {
              snippet: "First snippet.",
              title: "One",
              url: "https://one.test",
            },
          ],
          toolCallId: "call-1",
        }),
        ...textDelta("Summarizing both searches."),
        perplexityResult({
          results: [
            {
              snippet: "Second snippet.",
              title: "Two",
              url: "https://two.test",
            },
          ],
          toolCallId: "call-2",
        }),
      ]);

      expect(value.text).toMatchInlineSnapshot(`
        "First snippet.

        Second snippet.

        Summarizing both searches."
      `);
      expect(value.sources).toMatchInlineSnapshot(`
        [
          {
            "title": "One",
            "url": "https://one.test",
          },
          {
            "title": "Two",
            "url": "https://two.test",
          },
        ]
      `);
    });

    it("grounds the search model with the current date", async () => {
      const { searchModel } = await runProviderSearch(textDelta("An answer."));

      const system = searchModel.doStreamCalls[0]?.prompt.find(
        (message) => message.role === "system",
      );

      expect(system).toBeDefined();
      expect(JSON.stringify(system)).toContain("Today is");
    });
  });

  describe("a provider that hands over the pages it found", () => {
    const pages = [{ text: "Open 9 to 5.", url: "https://museum.test" }];

    /** Searches where the model's stream is `chunks`, read for pages first. */
    async function searchForPages(
      streams: (LanguageModelV4StreamPart[] | Error)[],
    ) {
      const model = createMockAIGatewayModel({ provider: "openrouter" });
      const remaining = [...streams];
      const searchModel = new MockLanguageModelV4({
        doStream: () => {
          const next = remaining.shift() ?? [];
          return next instanceof Error
            ? Promise.reject(next)
            : Promise.resolve({
                stream: simulateReadableStream({
                  chunks: [...next, finishPart],
                }),
              });
        },
      });
      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-12-31-web-search-pages"),
        {
          model,
          webSearch: rejectingWebSearchClient,
          webSearchModel: {
            model: searchModel,
            pageSearch: {
              instructions: "Search once.",
              pagesIn: (event) =>
                event === "pages" ? pages : event === "none" ? [] : undefined,
              providerOptions: {},
              toolChoice: "auto",
            },
          },
        },
      );
      const results = await collect(model, services);
      return { results, searches: searchModel.doStreamCalls.length };
    }

    it("returns the pages rather than what the model wrote", async () => {
      const { results, searches } = await searchForPages([
        [{ rawValue: "pages", type: "raw" }, ...textDelta("done")],
      ]);

      expect(results.map((result) => result._unsafeUnwrap())).toEqual([
        { kind: "excerpts", sources: pages },
      ]);
      expect(searches).toBe(1);
    });

    it("waits for a second search when the first finds nothing", async () => {
      const { results, searches } = await searchForPages([
        [
          { rawValue: "none", type: "raw" },
          { rawValue: "pages", type: "raw" },
          ...textDelta("done"),
        ],
      ]);

      expect(results.map((result) => result._unsafeUnwrap())).toEqual([
        { kind: "excerpts", sources: pages },
      ]);
      expect(searches).toBe(1);
    });

    it("returns no pages, rather than a summary, when every search finds nothing", async () => {
      const { results, searches } = await searchForPages([
        [{ rawValue: "none", type: "raw" }, ...textDelta("done")],
      ]);

      expect(results.map((result) => result._unsafeUnwrap())).toEqual([
        { kind: "excerpts", sources: [] },
      ]);
      expect(searches).toBe(1);
    });

    it("falls back to the model's summary when the search names no pages", async () => {
      const { results, searches } = await searchForPages([
        textDelta("done"),
        textDelta("It opens at 9."),
      ]);

      expect(results.at(-1)?._unsafeUnwrap()).toMatchObject({
        kind: "summary",
        text: "It opens at 9.",
      });
      expect(searches).toBe(2);
    });

    it("fails without a second request when the first is refused", async () => {
      const { results, searches } = await searchForPages([
        new Error("The plan's limit is reached."),
      ]);

      expect(results.at(-1)?._unsafeUnwrapErr()).toMatchObject({
        errorMessage:
          "Failed to perform web search: The plan's limit is reached.",
        errorType: "api-call",
      });
      expect(searches).toBe(1);
    });
  });

  describe("a first-party model", () => {
    it("searches through the platform endpoint", async () => {
      const model = createMockAIGatewayModel();
      const searchWeb = vi.fn<WebSearchClient>(() =>
        Promise.resolve({
          data: {
            results: [
              {
                publishedDate: "2026-07-01",
                text: "The passage that matched.",
                title: "One",
                url: "https://one.test",
              },
            ],
          },
          ok: true,
        }),
      );

      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-07-27-web-search-platform"),
        {
          model,
          webSearch: searchWeb,
        },
      );

      const results = await collect(model, services);

      expect(searchWeb.mock.calls[0]?.[0].input).toEqual({
        query: "what changed recently",
      });
      expect(results.map((r) => r._unsafeUnwrap())).toMatchInlineSnapshot(`
        [
          {
            "kind": "excerpts",
            "sources": [
              {
                "publishedDate": "2026-07-01",
                "text": "The passage that matched.",
                "title": "One",
                "url": "https://one.test",
              },
            ],
          },
        ]
      `);
    });

    it("reports a signed-out user instead of falling back to a provider", async () => {
      const model = createMockAIGatewayModel();

      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-07-27-web-search-out"),
        {
          model,
          webSearch: () =>
            Promise.resolve({
              errorMessage: "Sign in to search the web.",
              errorType: "not-authenticated",
              ok: false,
            }),
        },
      );

      const results = await collect(model, services);

      expect(results.map((r) => r._unsafeUnwrapErr())).toMatchInlineSnapshot(`
        [
          {
            "errorMessage": "Sign in to search the web.",
            "errorType": "not-authenticated",
            "responseBody": undefined,
          },
        ]
      `);
    });

    it("retries a burst against the shared rate limit before downgrading", async () => {
      const model = createMockAIGatewayModel();
      const searchWeb = vi
        .fn<WebSearchClient>()
        .mockResolvedValueOnce(unavailable)
        .mockResolvedValue({
          data: { results: [] },
          ok: true,
        });

      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-07-27-web-search-retry"),
        {
          model,
          webSearch: searchWeb,
          webSearchModel: { model: neverCalledSearchModel() },
        },
      );

      const results = await collect(model, services);

      expect(searchWeb).toHaveBeenCalledTimes(2);
      expect(results.at(-1)?._unsafeUnwrap().kind).toBe("excerpts");
    });

    it("falls back to the keyless search when our endpoint keeps failing", async () => {
      const model = createMockAIGatewayModel();
      const searchWeb = vi.fn<WebSearchClient>(() =>
        Promise.resolve(unavailable),
      );

      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-11-17-web-search-keeps-failing"),
        {
          model,
          webSearch: searchWeb,
          // Our provider's model has no search the gateway forwards.
          webSearchModel: { model: neverCalledSearchModel() },
        },
      );
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({
          id: 1,
          jsonrpc: "2.0",
          result: {
            content: [
              {
                text: "Title: One\nURL: https://one.test\nPublished: 2026-10-08T09:00:00.000Z\nAuthor: N/A\nHighlights:\nThe passage that matched.",
                type: "text",
              },
            ],
          },
        }),
      );

      const results = await collect(model, services);
      fetchSpy.mockRestore();

      expect(searchWeb).toHaveBeenCalledTimes(2);
      expect(results.at(-1)?._unsafeUnwrap()).toMatchObject({
        kind: "excerpts",
        sources: [{ url: "https://one.test" }],
      });
    });

    it("surfaces being out of credits without retrying or falling back", async () => {
      const model = createMockAIGatewayModel();
      const searchWeb = vi.fn<WebSearchClient>(() =>
        Promise.resolve({
          errorMessage: "Out of credits.",
          errorType: "payment-required" as const,
          ok: false as const,
        }),
      );

      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-07-27-web-search-broke"),
        {
          model,
          webSearch: searchWeb,
          webSearchModel: { model: neverCalledSearchModel() },
        },
      );

      const results = await collect(model, services);

      expect(searchWeb).toHaveBeenCalledTimes(1);
      expect(results.at(-1)?._unsafeUnwrapErr().errorType).toBe(
        "payment-required",
      );
    });
  });

  // A model on the person's own provider searches through our endpoint while
  // the host says the platform offers it (signed in, the switch on, search
  // available), and through its provider otherwise. One on a ChatGPT
  // plan always searches through that account.
  describe("routing a search by provider and the platform's offer", () => {
    const platformResults = { data: { results: [] }, ok: true as const };

    function setUp(
      provider: "chatgpt-account" | "instrument" | "openrouter",
      offered: boolean | undefined,
      platformSearch: WebSearchClient = () => Promise.resolve(platformResults),
    ) {
      const model = createMockAIGatewayModel({ provider });
      const searchWeb = vi.fn<WebSearchClient>(platformSearch);
      const providerSearch = new MockLanguageModelV4({
        doStream: () =>
          Promise.resolve({
            stream: simulateReadableStream({
              chunks: [...textDelta("What the provider found."), finishPart],
            }),
          }),
      });
      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-10-20-web-search-route"),
        {
          ...(offered !== undefined && {
            isPlatformSearchForEveryModel: () => offered,
          }),
          model,
          webSearch: searchWeb,
          webSearchModel: { model: providerSearch },
        },
      );
      return { model, providerSearch, searchWeb, services };
    }

    it.each([
      { offered: true, provider: "instrument", served: "excerpts" },
      { offered: false, provider: "instrument", served: "excerpts" },
      { offered: undefined, provider: "instrument", served: "excerpts" },
      { offered: true, provider: "openrouter", served: "excerpts" },
      { offered: false, provider: "openrouter", served: "summary" },
      { offered: undefined, provider: "openrouter", served: "summary" },
      { offered: true, provider: "chatgpt-account", served: "summary" },
    ] as const)(
      "a $provider model with the offer $offered gets $served",
      async ({ offered, provider, served }) => {
        const { model, providerSearch, searchWeb, services } = setUp(
          provider,
          offered,
        );

        const last = (await collect(model, services)).at(-1)?._unsafeUnwrap();

        expect(last?.kind).toBe(served);
        expect(searchWeb).toHaveBeenCalledTimes(served === "excerpts" ? 1 : 0);
        expect(providerSearch.doStreamCalls).toHaveLength(
          served === "summary" ? 1 : 0,
        );
      },
    );

    it.each([
      {
        failure: {
          errorMessage: "Web search failed with status 429.",
          errorType: "request-failed",
          ok: false,
          refusal: {
            code: "usage-limit-exceeded",
            resetsAt: "2026-11-19T00:00:00.000Z",
          },
        },
        platformCalls: 1,
        situation: "the free allowance is spent",
      },
      {
        failure: {
          errorMessage: "Web search failed with status 402.",
          errorType: "payment-required",
          ok: false,
          refusal: { code: "subscription-required", reason: "no-plan" },
        },
        platformCalls: 1,
        situation: "the plan leaves search out",
      },
      {
        failure: {
          errorMessage: "Sign in to Instrument to search the web.",
          errorType: "not-authenticated",
          ok: false,
        },
        platformCalls: 1,
        situation: "the person signed out",
      },
      { failure: unavailable, platformCalls: 2, situation: "it is down" },
    ] satisfies {
      failure: Awaited<ReturnType<WebSearchClient>>;
      platformCalls: number;
      situation: string;
    }[])(
      "falls back to the provider's search for a model of the person's own when $situation",
      async ({ failure, platformCalls }) => {
        const { model, searchWeb, services } = setUp("openrouter", true, () =>
          Promise.resolve(failure),
        );

        const last = (await collect(model, services)).at(-1)?._unsafeUnwrap();

        expect(searchWeb).toHaveBeenCalledTimes(platformCalls);
        expect(last).toMatchObject({
          kind: "summary",
          text: "What the provider found.",
        });
        expect(last?.platformRefusal).toEqual(
          "refusal" in failure ? failure.refusal : undefined,
        );
      },
    );

    it("asks our endpoint once when a model of the person's own has no search of its own", async () => {
      const model = createMockAIGatewayModel({ provider: "openai-compatible" });
      const searchWeb = vi.fn<WebSearchClient>(() =>
        Promise.resolve(unavailable),
      );
      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-10-20-web-search-route-no-backend"),
        {
          isPlatformSearchForEveryModel: () => true,
          model,
          webSearch: searchWeb,
        },
      );

      const last = (await collect(model, services)).at(-1);

      expect(searchWeb).toHaveBeenCalledTimes(2);
      expect(last?._unsafeUnwrapErr().errorType).toBe("api-call");
    });
  });

  describe("a model whose provider cannot search", () => {
    const signedOut: WebSearchClient = () =>
      Promise.resolve({
        errorMessage: "Sign in to search the web.",
        errorType: "not-authenticated",
        ok: false,
      });

    function setUp(platformSearch: WebSearchClient) {
      const model = createMockAIGatewayModel({ provider: "openai-compatible" });
      const { services } = createMockChatConfig(
        ChatIdSchema.parse("2026-10-10-web-search-keyless"),
        { model, webSearch: platformSearch },
      );
      return { model, services };
    }

    it("searches keyless when the user is signed out", async () => {
      const { model, services } = setUp(signedOut);
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({
          id: 1,
          jsonrpc: "2.0",
          result: {
            content: [
              {
                text: "Title: One\nURL: https://one.test\nPublished: 2026-10-08T09:00:00.000Z\nAuthor: N/A\nHighlights:\nThe passage that matched.",
                type: "text",
              },
            ],
          },
        }),
      );

      const results = await collect(model, services);
      fetchSpy.mockRestore();

      expect(results.map((r) => r._unsafeUnwrap())).toMatchInlineSnapshot(`
        [
          {
            "costDollars": 0,
            "kind": "excerpts",
            "sources": [
              {
                "author": undefined,
                "publishedDate": "2026-10-08T09:00:00.000Z",
                "text": "The passage that matched.",
                "title": "One",
                "url": "https://one.test",
              },
            ],
          },
        ]
      `);
    });

    it("leaves a signed-in user on our endpoint", async () => {
      const { model, services } = setUp(() =>
        Promise.resolve({
          data: { costDollars: 0.007, results: [] },
          ok: true,
        }),
      );
      const fetchSpy = vi.spyOn(globalThis, "fetch");

      const results = await collect(model, services);
      fetchSpy.mockRestore();

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(results.at(-1)?._unsafeUnwrap()).toMatchObject({
        kind: "excerpts",
      });
    });

    it("searches keyless, without retrying, when the free allowance is spent, and says so", async () => {
      const resetsAt = "2026-11-19T00:00:00.000Z";
      const platformSearch = vi.fn<WebSearchClient>(() =>
        Promise.resolve({
          errorMessage: "Web search failed with status 429.",
          errorType: "request-failed",
          ok: false,
          refusal: { code: "usage-limit-exceeded", resetsAt },
        }),
      );
      const { model, services } = setUp(platformSearch);
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({
          id: 1,
          jsonrpc: "2.0",
          result: {
            content: [
              {
                text: "Title: One\nURL: https://one.test\nPublished: 2026-10-08T09:00:00.000Z\nAuthor: N/A\nHighlights:\nThe passage that matched.",
                type: "text",
              },
            ],
          },
        }),
      );

      const results = await collect(model, services);
      fetchSpy.mockRestore();

      expect(platformSearch).toHaveBeenCalledTimes(1);
      expect(results.at(-1)?._unsafeUnwrap()).toMatchObject({
        kind: "excerpts",
        platformRefusal: { code: "usage-limit-exceeded", resetsAt },
        sources: [{ url: "https://one.test" }],
      });
    });

    it("carries the refusal, never a sign-in, when the allowance is spent and the keyless search fails", async () => {
      const resetsAt = "2026-11-19T00:00:00.000Z";
      const { model, services } = setUp(() =>
        Promise.resolve({
          errorMessage: "Web search failed with status 429.",
          errorType: "request-failed",
          ok: false,
          refusal: { code: "usage-limit-exceeded", resetsAt },
        }),
      );
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("", { status: 500 }));

      const results = await collect(model, services);
      fetchSpy.mockRestore();

      expect(results.map((r) => r._unsafeUnwrapErr())).toMatchInlineSnapshot(`
        [
          {
            "errorMessage": "The free web search failed with status 500. Try again in a moment.",
            "errorType": "api-call",
            "refusal": {
              "code": "usage-limit-exceeded",
              "resetsAt": "2026-11-19T00:00:00.000Z",
            },
          },
        ]
      `);
    });

    it("offers signing in when the keyless search fails", async () => {
      const { model, services } = setUp(signedOut);
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response("", { status: 500 }));

      const results = await collect(model, services);
      fetchSpy.mockRestore();

      expect(results.map((r) => r._unsafeUnwrapErr())).toMatchInlineSnapshot(`
        [
          {
            "errorMessage": "The free web search failed with status 500. Try again in a moment, or sign in to Instrument to search the web.",
            "errorType": "not-authenticated",
          },
        ]
      `);
    });
  });
});
