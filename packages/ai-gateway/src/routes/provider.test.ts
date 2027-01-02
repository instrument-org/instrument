import {
  AI_GATEWAY_API_KEY_NOT_NEEDED,
  AI_GATEWAY_API_PATH,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { Hono } from "hono";
import { zstdDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  CLIENT_SESSION_ID_HEADER,
  CLIENT_TURN_SESSION_ID_HEADER,
  PROVIDERS_PATH,
} from "../constants";
import { resetConnectionPaces } from "../lib/connection-pace";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import {
  heldBytes,
  heldReplyServer,
  largeResponsesBody,
} from "../test/held-memory";
import { workersAiTestOpenAiCompatBaseUrl } from "../test/workers-ai-fixtures";
import { type AIGatewayEnv, type ReportPlatformRefusal } from "../types";
import { providerApp } from "./provider";

function AIProviderConfigId(id: string): AIGatewayProviderConfig.Type["id"] {
  // Branded ID; a bare string is fine for this test.
  return id as AIGatewayProviderConfig.Type["id"];
}

/** The gateway with one provider configured, mounted where the real one is. */
function gatewayWith(
  config: AIGatewayProviderConfig.Type,
  vars: {
    isSpent?: AIGatewayEnv["Variables"]["isSpent"];
    joinHostedLine?: AIGatewayEnv["Variables"]["joinHostedLine"];
    reportPlatformRefusal?: ReportPlatformRefusal;
  } = {},
) {
  return new Hono<AIGatewayEnv>()
    .basePath(AI_GATEWAY_API_PATH)
    .use("*", async (context, next) => {
      context.set("getAIProviderConfigs", () => [config]);
      context.set("captureException", vi.fn());
      context.set("clientInfo", {
        clientArch: "arm64",
        clientName: "studio",
        clientPlatform: "darwin",
        clientVersion: "1.0.0",
      });
      if (vars.isSpent) {
        context.set("isSpent", vars.isSpent);
      }
      if (vars.joinHostedLine) {
        context.set("joinHostedLine", vars.joinHostedLine);
      }
      if (vars.reportPlatformRefusal) {
        context.set("reportPlatformRefusal", vars.reportPlatformRefusal);
      }
      await next();
    })
    .route(PROVIDERS_PATH, providerApp);
}

/** The headers the proxied request left with. */
async function forwardedHeaders(
  config: AIGatewayProviderConfig.Type,
  request: Parameters<typeof forwardedRequest>[1] = {},
) {
  return (await forwardedRequest(config, request)).headers;
}

/** The request the gateway sent the provider. */
async function forwardedRequest(
  config: AIGatewayProviderConfig.Type,
  request: {
    body?: string;
    headers?: Record<string, string>;
    path?: string;
  } = {},
) {
  const upstream = vi.fn<typeof fetch>(() =>
    Promise.resolve(new Response("{}")),
  );
  vi.stubGlobal("fetch", upstream);
  await gatewayWith(config).request(
    `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${config.id}${request.path ?? "/models"}`,
    {
      body: request.body,
      headers: {
        authorization: "Bearer internal-gateway-key",
        "x-api-key": "internal-gateway-key",
        "x-goog-api-key": "internal-gateway-key",
        ...request.headers,
      },
      method: request.body === undefined ? "GET" : "POST",
    },
  );
  const [input, init] = upstream.mock.calls[0] ?? [];
  if (input === undefined) {
    throw new Error("the gateway never reached the provider");
  }
  return new Request(input, init);
}

afterEach(() => {
  resetConnectionPaces();
  vi.unstubAllGlobals();
});

describe("provider proxy auth headers", () => {
  it("sends no key to a provider that needs none", async () => {
    const headers = await forwardedHeaders({
      apiKey: AI_GATEWAY_API_KEY_NOT_NEEDED,
      baseURL: "http://localhost:11434",
      cacheIdentifier: "ollama",
      id: AIProviderConfigId("ollama"),
      type: "ollama",
    });
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get("x-api-key")).toBeNull();
    expect(headers.get("x-goog-api-key")).toBeNull();
  });

  it("sends the provider's own key in place of the gateway's", async () => {
    const headers = await forwardedHeaders({
      apiKey: "provider-key",
      cacheIdentifier: "openai",
      id: AIProviderConfigId("openai"),
      type: "openai",
    });
    expect(headers.get("authorization")).toBe("Bearer provider-key");
    expect(headers.get("x-api-key")).toBeNull();
    expect(headers.get("x-goog-api-key")).toBeNull();
  });
});

describe("ChatGPT account responses", () => {
  it("sends the session as the session-id header the plan caches by", async () => {
    const headers = await forwardedHeaders(
      {
        apiKey: "plan-token",
        cacheIdentifier: "chatgpt-account",
        id: AIProviderConfigId("chatgpt-account"),
        type: "chatgpt-account",
      },
      {
        body: JSON.stringify({ input: [], model: "gpt-5.6-sol", stream: true }),
        headers: { [CLIENT_SESSION_ID_HEADER]: "ses_1" },
        path: "/responses",
      },
    );
    expect(headers.get("session-id")).toBe("ses_1");
    expect(headers.get(CLIENT_SESSION_ID_HEADER)).toBeNull();
  });

  it("sends the request compressed with zstd", async () => {
    const request = await forwardedRequest(
      {
        apiKey: "plan-token",
        cacheIdentifier: "chatgpt-account",
        id: AIProviderConfigId("chatgpt-account"),
        type: "chatgpt-account",
      },
      {
        body: JSON.stringify({ input: [], model: "gpt-5.6-sol", stream: true }),
        path: "/responses",
      },
    );
    const sent = Buffer.from(await request.arrayBuffer());
    expect(request.headers.get("content-encoding")).toBe("zstd");
    expect(request.headers.get("content-length")).toBe(String(sent.length));
    expect(JSON.parse(zstdDecompressSync(sent).toString())).toMatchObject({
      input: [],
      model: "gpt-5.6-sol",
      store: false,
    });
  });

  it("sends an API key's Responses request uncompressed", async () => {
    const body = JSON.stringify({ input: [], model: "gpt-5.6-sol" });
    const request = await forwardedRequest(
      {
        apiKey: "key",
        cacheIdentifier: "openai",
        id: AIProviderConfigId("openai"),
        type: "openai",
      },
      { body, path: "/responses" },
    );
    expect(request.headers.get("content-encoding")).toBeNull();
    expect(await request.text()).toBe(body);
  });
});

describe("a subscription account's refused token", () => {
  /** A gateway whose one account holds `plan-token` until the host replaces it. */
  function gatewayReplacing(
    type: "chatgpt-account" | "grok-account",
    replaces: boolean,
  ) {
    let config: AIGatewayProviderConfig.Type = {
      apiKey: "plan-token",
      cacheIdentifier: type,
      id: AIProviderConfigId(type),
      type,
    };
    const replaceRefusedCredential = vi.fn(() => {
      if (replaces) {
        config = { ...config, apiKey: "new-token" };
      }
      return Promise.resolve(replaces);
    });
    const gateway = new Hono<AIGatewayEnv>()
      .basePath(AI_GATEWAY_API_PATH)
      .use("*", async (context, next) => {
        context.set("getAIProviderConfigs", () => [config]);
        context.set("captureException", vi.fn());
        context.set("replaceRefusedCredential", replaceRefusedCredential);
        await next();
      })
      .route(PROVIDERS_PATH, providerApp);
    return { gateway, replaceRefusedCredential };
  }

  function sendTo(gateway: Hono<AIGatewayEnv>, type: string) {
    return gateway.request(
      `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${type}/responses`,
      {
        body: JSON.stringify({ input: [], model: "m", stream: true }),
        headers: { authorization: "Bearer internal-gateway-key" },
        method: "POST",
      },
    );
  }

  it.each(["chatgpt-account", "grok-account"] as const)(
    "sends a %s request once more with the token that replaced it",
    async (type) => {
      const upstream = vi.fn<typeof fetch>((input, init) =>
        Promise.resolve(
          new Request(input, init).headers.get("authorization") ===
            "Bearer new-token"
            ? new Response("data: {}\n\n")
            : new Response("{}", { status: 401 }),
        ),
      );
      vi.stubGlobal("fetch", upstream);
      const { gateway, replaceRefusedCredential } = gatewayReplacing(
        type,
        true,
      );

      const response = await sendTo(gateway, type);

      expect(response.status).toBe(200);
      expect(replaceRefusedCredential).toHaveBeenCalledWith(type, "plan-token");
      expect(upstream).toHaveBeenCalledTimes(2);
    },
  );

  it("passes the 401 on when no token replaces the refused one", async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("{}", { status: 401 })),
    );
    vi.stubGlobal("fetch", upstream);
    const { gateway } = gatewayReplacing("grok-account", false);

    const response = await sendTo(gateway, "grok-account");

    expect(response.status).toBe(401);
    expect(upstream).toHaveBeenCalledTimes(1);
  });
});

describe("Workers AI session affinity", () => {
  it.each([
    {
      baseURL: workersAiTestOpenAiCompatBaseUrl,
      expected: "ses_1",
      name: "a Workers AI config",
    },
    {
      baseURL: "https://example.com/v1",
      expected: null,
      name: "another OpenAI-compatible config",
    },
  ])("sends x-session-affinity to $name", async ({ baseURL, expected }) => {
    const headers = await forwardedHeaders(
      {
        apiKey: "key",
        baseURL,
        cacheIdentifier: "compat",
        id: AIProviderConfigId("compat"),
        type: "openai-compatible",
      },
      { headers: { [CLIENT_SESSION_ID_HEADER]: "ses_1" } },
    );
    expect(headers.get("x-session-affinity")).toBe(expected);
  });
});

describe("a server of the person's own at an address with no /v1", () => {
  const body = JSON.stringify({ messages: [], model: "sonar" });

  /** A chat sent to a server that answers only at these paths. */
  async function chatWith(answers: Record<string, () => Response>) {
    const sent: { body: string; path: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const request = new Request(input, init);
        const { pathname } = new URL(request.url);
        sent.push({ body: await request.text(), path: pathname });
        return (
          answers[pathname]?.() ?? new Response("no route", { status: 404 })
        );
      }),
    );
    const response = await gatewayWith({
      apiKey: "key",
      baseURL: "https://models.example.test",
      cacheIdentifier: "own",
      id: AIProviderConfigId("own"),
      type: "openai-compatible",
    }).request(`${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/own/chat/completions`, {
      body,
      method: "POST",
    });
    return { sent, text: await response.text() };
  }

  // Perplexity lists models under /v1 and chats only outside it.
  it("sends the whole chat to the address as typed when /v1 has no chats", async () => {
    expect(
      await chatWith({ "/chat/completions": () => new Response("answered") }),
    ).toEqual({
      sent: [
        { body, path: "/v1/chat/completions" },
        { body, path: "/chat/completions" },
      ],
      text: "answered",
    });
  });

  it("passes on what /v1 said when neither address has the chat", async () => {
    const { text } = await chatWith({
      "/v1/chat/completions": () =>
        new Response("no such model", { status: 404 }),
    });
    expect(text).toBe("no such model");
  });
});

describe("OpenCode", () => {
  it.each([
    {
      expected: "https://opencode.ai/zen/go/v1/messages",
      path: "/messages",
      type: "opencode-go",
    },
    {
      expected: "https://opencode.ai/zen/v1/responses",
      path: "/responses",
      type: "opencode-zen",
    },
    {
      expected:
        "https://opencode.ai/zen/v1/models/gemini-3.7-flash:streamGenerateContent",
      path: "/models/gemini-3.7-flash:streamGenerateContent",
      type: "opencode-zen",
    },
  ] as const)(
    "sends $path for $type to $expected with every key header and the session",
    async ({ expected, path, type }) => {
      const upstream = vi.fn<typeof fetch>(() =>
        Promise.resolve(new Response("{}")),
      );
      vi.stubGlobal("fetch", upstream);
      await gatewayWith({
        apiKey: "opencode-key",
        cacheIdentifier: type,
        id: AIProviderConfigId(type),
        type,
      }).request(`${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${type}${path}`, {
        headers: {
          authorization: "Bearer internal-gateway-key",
          [CLIENT_SESSION_ID_HEADER]: "ses_1",
        },
      });
      const [input, init] = upstream.mock.calls[0] ?? [];
      if (input === undefined) {
        throw new Error("the gateway never reached the provider");
      }
      const request = new Request(input, init);
      expect(request.url).toBe(expected);
      expect(request.headers.get("authorization")).toBe("Bearer opencode-key");
      expect(request.headers.get("x-api-key")).toBe("opencode-key");
      expect(request.headers.get("x-goog-api-key")).toBe("opencode-key");
      expect(request.headers.get("x-opencode-session")).toBe("ses_1");
    },
  );
});

describe("Responses streams that close early", () => {
  const createdEvent = `data: ${JSON.stringify({ response: { id: "resp_1" }, sequence_number: 0, type: "response.created" })}\n\n`;
  const completedEvent = `data: ${JSON.stringify({ response: { id: "resp_1", output: [] }, sequence_number: 1, type: "response.completed" })}\n\n`;
  const eventStream = (text: string) =>
    new Response(text, { headers: { "content-type": "text/event-stream" } });

  it.each(["openai", "chatgpt-account"] as const)(
    "sends a %s request again, body and all, when it closed after only response.created",
    async (type) => {
      const upstream = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(eventStream(createdEvent))
        .mockResolvedValueOnce(eventStream(createdEvent + completedEvent));
      vi.stubGlobal("fetch", upstream);
      const response = await gatewayWith({
        apiKey: "key",
        cacheIdentifier: type,
        id: AIProviderConfigId(type),
        type,
      }).request(`${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${type}/responses`, {
        body: JSON.stringify({ input: [], model: "gpt-5.6-sol", stream: true }),
        headers: { authorization: "Bearer internal-gateway-key" },
        method: "POST",
      });
      expect(await response.text()).toBe(createdEvent + completedEvent);
      expect(upstream).toHaveBeenCalledTimes(2);
      const bodies = await Promise.all(
        upstream.mock.calls.map(([input, init]) =>
          new Request(input, init).text(),
        ),
      );
      expect(bodies[1]).toBe(bodies[0]);
      expect(bodies[0]).toContain("gpt-5.6-sol");
    },
  );

  it("answers a ChatGPT account request that asked not to stream with a 502", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() => Promise.resolve(eventStream(createdEvent))),
    );
    const response = await gatewayWith({
      apiKey: "plan-token",
      cacheIdentifier: "chatgpt-account",
      id: AIProviderConfigId("chatgpt-account"),
      type: "chatgpt-account",
    }).request(
      `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/chatgpt-account/responses`,
      {
        body: JSON.stringify({ input: [], model: "gpt-5.6-sol" }),
        headers: { authorization: "Bearer internal-gateway-key" },
        method: "POST",
      },
    );
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { code: "stream_ended_early" },
    });
  });
});

describe("Responses request bodies", () => {
  const BODY_BYTES = 32 * 1024 * 1024;
  const firstEvents = [
    {
      response: { id: "resp_1" },
      sequence_number: 0,
      type: "response.created",
    },
    { delta: "ok", sequence_number: 1, type: "response.output_text.delta" },
  ]
    .map((event) => `data: ${JSON.stringify(event)}\n\n`)
    .join("");
  const lastEvent = `data: ${JSON.stringify({ response: { id: "resp_1", output: [] }, sequence_number: 2, type: "response.completed" })}\n\n`;

  // A model request carries the whole conversation, screenshots included, and
  // a reply can stream for minutes: every copy kept until it ends is kept
  // once more for each request in flight.
  it.each(["openai", "chatgpt-account", OUR_PROVIDER_CONFIG.type] as const)(
    "keeps no copy of a %s request's body while its reply streams",
    { timeout: 30_000 },
    async (type) => {
      const upstream = await heldReplyServer(firstEvents, lastEvent);
      const gateway = gatewayWith({
        apiKey: "key",
        baseURL: upstream.url,
        cacheIdentifier: type,
        id: AIProviderConfigId(type),
        type,
      });
      const before = heldBytes();
      const response = await gateway.request(
        `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${type}/responses`,
        {
          ...largeResponsesBody(BODY_BYTES),
          headers: { authorization: "Bearer internal-gateway-key" },
          method: "POST",
        },
      );
      await upstream.replyStarted;
      const held = heldBytes() - before;
      upstream.finish();
      await response.text();
      upstream.close();

      expect(upstream.received.bytes).toBeGreaterThan(BODY_BYTES);
      expect(upstream.received.contentLength).toBe(
        String(upstream.received.sentBytes),
      );
      expect(held).toBeLessThan(BODY_BYTES / 4);
    },
  );
});

describe("our platform's refusals", () => {
  const ours: AIGatewayProviderConfig.Type = {
    ...OUR_PROVIDER_CONFIG,
    apiKey: "account-token",
    baseURL: "https://api.example.test",
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const refused = (code: string, status = 429, retryAfter = "5") =>
    Response.json(
      { error: { code, message: "Not now" } },
      { headers: { "retry-after": retryAfter }, status },
    );

  /** A `rate-limit-exceeded`, as the platform says whose limit it was. */
  const throttled = (limitedBy?: "account" | "model") =>
    Response.json(
      { error: { code: "rate-limit-exceeded", limitedBy, message: "Not now" } },
      { headers: { "retry-after": "60" }, status: 429 },
    );

  /** Answers each request in turn, noting the whole of what each one sent. */
  function platform(...answers: (() => Response)[]) {
    const sent: { body: string; path: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const answer = answers[sent.length] ?? (() => Response.json({}));
        const request = new Request(input, init);
        const entry = { body: "", path: new URL(request.url).pathname };
        sent.push(entry);
        entry.body = await request.text();
        return answer();
      }),
    );
    return sent;
  }

  const send = async (
    vars: Parameters<typeof gatewayWith>[1] = {},
    {
      body = JSON.stringify({ input: [], model: "instrument/auto" }),
      headers,
      path = "/responses",
      signal,
    }: {
      body?: string;
      headers?: Record<string, string>;
      path?: string;
      signal?: AbortSignal;
    } = {},
  ) =>
    gatewayWith(ours, vars).request(
      `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${ours.id}${path}`,
      { body, headers, method: "POST", signal },
    );

  it.each([
    ["/responses", "concurrency-limit"],
    ["/chat/completions", "concurrency-limit"],
    ["/decision", "concurrency-limit"],
  ])(
    "sends %s again, whole, once %s has been waited out",
    async (path, code) => {
      const sent = platform(() => refused(code));
      const report = vi.fn<ReportPlatformRefusal>();

      const answered = send({ reportPlatformRefusal: report }, { path });
      await vi.advanceTimersByTimeAsync(4999);
      expect(sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);

      expect((await answered).status).toBe(200);
      expect(sent).toHaveLength(2);
      expect(sent[0]?.body).not.toBe("");
      expect(sent[1]).toEqual(sent[0]);
      expect(report).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["usage-limit-exceeded", 429],
    ["subscription-required", 402],
    ["meter-unavailable", 503],
  ])(
    "passes %s on at once, holding nobody else, and tells the app",
    async (code, status) => {
      const sent = platform(() => refused(code, status, "3600"));
      const report = vi.fn<ReportPlatformRefusal>();

      const response = await send({ reportPlatformRefusal: report });

      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ error: { code } });
      expect((await send()).status).toBe(200);
      expect(sent).toHaveLength(2);
      expect(report).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code, retryAfterSeconds: 3600, status }),
      );
    },
  );

  it.each(["/responses", "/decision"])(
    "waits out the account's own limit for a %s, holding the others too",
    async (path) => {
      const sent = platform(() => throttled("account"));
      const report = vi.fn<ReportPlatformRefusal>();

      const answers = [send({ reportPlatformRefusal: report }, { path })];
      await vi.advanceTimersByTimeAsync(0);
      answers.push(send({}, { path }));
      await vi.advanceTimersByTimeAsync(59_999);
      expect(sent).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);

      for (const answer of await Promise.all(answers)) {
        expect(answer.status).toBe(200);
      }
      expect(sent).toHaveLength(3);
      expect(report).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["/responses", "model"],
    ["/decision", "model"],
    ["/responses", undefined],
  ] as const)(
    "passes on at once a %s throttled by %s, holding nobody else",
    async (path, limitedBy) => {
      const sent = platform(() => throttled(limitedBy));
      const report = vi.fn<ReportPlatformRefusal>();

      const response = await send({ reportPlatformRefusal: report }, { path });

      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("60");
      expect(await response.json()).toMatchObject({
        error: { code: "rate-limit-exceeded" },
      });
      expect((await send({}, { path })).status).toBe(200);
      expect(sent).toHaveLength(2);
      expect(report).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code: "rate-limit-exceeded" }),
      );
    },
  );

  it("passes on an upstream provider's own 429", async () => {
    const sent = platform(() =>
      Response.json({ error: { message: "slow down" } }, { status: 429 }),
    );

    expect((await send()).status).toBe(429);
    expect(sent).toHaveLength(1);
  });

  it("never sends again once the answer has begun", async () => {
    const sent = platform(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              controller.enqueue(
                new TextEncoder().encode(
                  'data: {"error":{"code":"concurrency-limit"}}\n\n',
                ),
              );
              controller.error(new Error("connection reset"));
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    );

    const response = await send({}, { path: "/chat/completions" });
    await expect(response.text()).rejects.toThrow("connection reset");
    await vi.advanceTimersByTimeAsync(60_000);

    expect(sent).toHaveLength(1);
  });

  it("says whose turn is in line until its request goes out, each time it waits", async () => {
    const steps: string[] = [];
    let forwarded = new Headers();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((_input, init) => {
        steps.push("sent");
        forwarded = new Headers(init?.headers);
        return Promise.resolve(
          steps.length < 4 ? refused("concurrency-limit") : Response.json({}),
        );
      }),
    );

    const answered = send(
      {
        joinHostedLine: (sessionId) => {
          steps.push(`${sessionId} joined`);
          return () => steps.push(`${sessionId} left`);
        },
      },
      {
        headers: {
          [CLIENT_SESSION_ID_HEADER]: "ses_chat",
          [CLIENT_TURN_SESSION_ID_HEADER]: "ses_task",
        },
      },
    );
    await vi.advanceTimersByTimeAsync(4999);
    expect(steps).toEqual([
      "ses_task joined",
      "ses_task left",
      "sent",
      "ses_task joined",
    ]);
    await vi.advanceTimersByTimeAsync(1);
    await answered;

    expect(steps.slice(4)).toEqual(["ses_task left", "sent"]);
    expect(forwarded.get(CLIENT_TURN_SESSION_ID_HEADER)).toBeNull();
  });

  it("sends decisions first, then the chat's own reply, then its tasks'", async () => {
    const sent = platform(() => refused("concurrency-limit"));
    const inChat = (turn: string) => ({
      [CLIENT_SESSION_ID_HEADER]: "ses_chat",
      [CLIENT_TURN_SESSION_ID_HEADER]: turn,
    });
    const answers = [
      send({}, { body: '"first"', headers: inChat("ses_first") }),
    ];
    await vi.advanceTimersByTimeAsync(0);
    answers.push(
      send({}, { body: '"task"', headers: inChat("ses_task") }),
      send({}, { body: '"reply"', headers: inChat("ses_chat") }),
    );
    await vi.advanceTimersByTimeAsync(0);
    answers.push(send({}, { body: '"decision"', path: "/decision" }));
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all(answers.map(async (each) => (await each).text()));
    await vi.advanceTimersByTimeAsync(0);

    expect(sent.map(({ body }) => body)).toEqual([
      '"first"',
      '"decision"',
      '"reply"',
      '"first"',
      '"task"',
    ]);
  });

  it("sends refused requests again ahead of one that came after them", async () => {
    const busy = () => refused("concurrency-limit");
    const sent = platform(busy, busy, busy, busy);

    const answers = ["1", "2", "3", "4", "5"].map((body) => send({}, { body }));
    await vi.advanceTimersByTimeAsync(5000);
    await Promise.all(answers.map(async (each) => (await each).text()));

    expect(sent.map(({ body }) => body).join("")).toBe("123412345");
  });

  it("sends nothing more for a request whose client gave up while it waited", async () => {
    const sent = platform(() => refused("concurrency-limit"));
    const stop = new AbortController();

    const answered = send({}, { signal: stop.signal });
    await vi.advanceTimersByTimeAsync(1000);
    stop.abort();

    expect((await answered).status).toBe(499);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(1);
  });
});

describe("a refusal by a provider the person brought", () => {
  const theirs = (id: string): AIGatewayProviderConfig.Type => ({
    apiKey: "provider-key",
    cacheIdentifier: "openai",
    id: AIProviderConfigId(id),
    type: "openai",
  });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A provider that refuses the first request with `headers` and takes the rest. */
  function provider(headers: Record<string, string>) {
    const upstream = vi
      .fn<typeof fetch>(() => Promise.resolve(Response.json({})))
      .mockResolvedValueOnce(
        new Response("slow down", { headers, status: 429 }),
      );
    vi.stubGlobal("fetch", upstream);
    return upstream;
  }

  const send = async (
    config: AIGatewayProviderConfig.Type,
    vars: Parameters<typeof gatewayWith>[1] = {},
    { path = "/chat/completions", ...init }: RequestInit & { path?: string } = {
      body: "{}",
    },
  ) =>
    gatewayWith(config, vars).request(
      `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${config.id}${path}`,
      { method: "POST", ...init },
    );

  it.each<[string, (model: string) => RequestInit & { path?: string }]>([
    [
      "its body",
      (model) => ({ body: JSON.stringify({ model, messages: ["hi"] }) }),
    ],
    [
      "its path",
      (model) => ({
        body: "{}",
        path: `/models/${model}:streamGenerateContent`,
      }),
    ],
    [
      "a header",
      (model) => ({ body: "{}", headers: { "ai-language-model-id": model } }),
    ],
  ])(
    "holds only the model refused, named in %s, and sends each body whole",
    async (_where, asking) => {
      const upstream = provider({ "retry-after": "30" });
      const bodies: string[] = [];
      upstream.mockImplementation(async (input, init) => {
        bodies.push(await new Request(input, init).text());
        return Response.json({});
      });
      const ask = (model: string) => send(theirs("home"), {}, asking(model));

      expect((await ask("large")).status).toBe(429);
      const held = ask("large");
      expect((await ask("small")).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(30_000);
      expect((await held).status).toBe(200);
      expect(bodies).toEqual([asking("small").body, asking("large").body]);
    },
  );

  it("holds every model of a ChatGPT account, whose limits are the plan's", async () => {
    const upstream = provider({ "retry-after": "30" });
    const account: AIGatewayProviderConfig.Type = {
      ...theirs("plan"),
      type: "chatgpt-account",
    };
    const ask = (model: string) =>
      send(
        account,
        {},
        { body: JSON.stringify({ model, input: [] }), path: "/responses" },
      );

    expect((await ask("large")).status).toBe(429);
    const held = ask("small");
    await vi.advanceTimersByTimeAsync(29_000);
    expect(upstream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    await held;
    expect(upstream.mock.calls.length).toBeGreaterThan(1);
  });

  it("goes to its caller, and holds that connection's other requests for as long as it asks", async () => {
    const upstream = provider({ "retry-after": "30" });

    const refused = await send(theirs("home"));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("30");
    expect(await refused.text()).toBe("slow down");

    const held = send(theirs("home"));
    await vi.advanceTimersByTimeAsync(0);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect((await send(theirs("work"))).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect((await held).status).toBe(200);
  });

  it.each<[string, Record<string, string>, boolean]>([
    ["names no wait", {}, false],
    ["names a longer wait than a minute", { "retry-after": "61" }, false],
    ["says the plan is spent", { "retry-after": "30" }, true],
    [
      "says not to try again",
      { "retry-after": "30", "x-should-retry": "false" },
      false,
    ],
  ])("holds nothing when it %s", async (_what, headers, isSpent) => {
    const upstream = provider(headers);

    await send(theirs("home"), { isSpent: () => isSpent });
    expect((await send(theirs("home"))).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it("lets a request go to hear for itself after a minute of holds", async () => {
    const upstream = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response("slow down", {
          headers: { "retry-after": "40" },
          status: 429,
        }),
      ),
    );
    vi.stubGlobal("fetch", upstream);
    await send(theirs("home"));
    const waiting = [send(theirs("home")), send(theirs("home"))];
    await vi.advanceTimersByTimeAsync(59_999);
    expect(upstream).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);

    const answers = await Promise.all(waiting);
    expect(answers.map(({ status }) => status)).toEqual([429, 429]);
  });

  it("caps no number of requests at once", async () => {
    const upstream = vi.fn<typeof fetch>(() => new Promise(() => undefined));
    vi.stubGlobal("fetch", upstream);
    for (let index = 0; index < 20; index += 1) {
      void send(theirs("home"));
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(upstream).toHaveBeenCalledTimes(20);
  });
});

describe("Anthropic thinking it cannot verify", () => {
  const config = {
    apiKey: "key",
    cacheIdentifier: "anthropic",
    id: AIProviderConfigId("anthropic"),
    type: "anthropic",
  } as const satisfies AIGatewayProviderConfig.Type;
  const staleThinking = JSON.stringify({
    error: {
      message:
        "messages.3.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
      type: "invalid_request_error",
    },
    type: "error",
  });

  /**
   * Sends one request per entry of `thinking`, all from `sessionId`. An
   * undefined one leaves the field out, as a chat's turns do.
   */
  async function send(
    firstReply: Response,
    {
      sessionId = "ses_a",
      thinking = [undefined],
    }: { sessionId?: string; thinking?: (string | undefined)[] } = {},
  ) {
    const sent: Request[] = [];
    const replies = [firstReply];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>((input, init) => {
        sent.push(new Request(input, init));
        return Promise.resolve(replies.shift() ?? new Response("{}"));
      }),
    );
    const gateway = gatewayWith(config);
    let response = new Response();
    for (const type of thinking) {
      response = await gateway.request(
        `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${config.id}/messages`,
        {
          body: JSON.stringify({
            messages: [],
            model: "claude-sonnet-5-5",
            ...(type !== undefined && { thinking: { type } }),
          }),
          headers: {
            "anthropic-beta": "fine-grained-tool-streaming-2025-05-14",
            [CLIENT_TURN_SESSION_ID_HEADER]: sessionId,
            "x-api-key": "internal-gateway-key",
          },
          method: "POST",
        },
      );
    }
    return { response, sent };
  }

  it("sends a refused request again with that thinking dropped", async () => {
    const { response, sent } = await send(
      new Response(staleThinking, { status: 400 }),
    );

    expect(response.status).toBe(200);
    expect(sent).toHaveLength(2);
    const retried = sent[1];
    expect(retried?.headers.get("anthropic-beta")).toBe(
      "fine-grained-tool-streaming-2025-05-14,thinking-binding-controls-2026-08-01",
    );
    expect(await retried?.json()).toMatchObject({
      thinking: {
        block_binding: { prefix_mismatch_behavior: "drop_block" },
        type: "adaptive",
      },
    });
  });

  it("asks for the drop up front once the session has been refused", async () => {
    const { sent } = await send(new Response(staleThinking, { status: 400 }), {
      sessionId: "ses_refused",
      thinking: [undefined, "adaptive", "disabled"],
    });
    const other = await send(new Response("{}"), { sessionId: "ses_other" });

    const asked = await Promise.all(
      [...sent, ...other.sent].map(async (request) =>
        (await request.text()).includes("drop_block"),
      ),
    );
    // Refused and sent again; dropped up front; thinking off, where Anthropic
    // refuses the setting; a session never refused.
    expect(asked).toEqual([false, true, true, false, false]);
  });

  it("passes any other refusal through unsent again", async () => {
    const { response, sent } = await send(
      new Response('{"error":{"message":"prompt is too long"}}', {
        status: 400,
      }),
      { sessionId: "ses_too_long" },
    );

    expect(response.status).toBe(400);
    expect(sent).toHaveLength(1);
  });
});

describe("encrypted reasoning a provider cannot read", () => {
  const oldReasoning = {
    encrypted_content: "sealed-under-the-old-account",
    id: "rs_1",
    summary: [],
    type: "reasoning",
  };
  const newReasoning = {
    ...oldReasoning,
    encrypted_content: "sealed-under-the-new-account",
    id: "rs_2",
  };
  const callFields = {
    arguments: "{}",
    call_id: "call_1",
    name: "look",
    type: "function_call",
  };
  const call = { ...callFields, id: "fc_1" };
  const result = {
    call_id: "call_1",
    output: "ok",
    type: "function_call_output",
  };
  const message = { content: "Done", id: "msg_1", role: "assistant" };
  const question = {
    content: [{ text: "Go on", type: "input_text" }],
    role: "user",
  };
  const history = [oldReasoning, call, result, message, question];
  const historyWithout = [
    callFields,
    result,
    { content: "Done", role: "assistant" },
    question,
  ];

  const openAIError = {
    code: "invalid_encrypted_content",
    message:
      "The encrypted content for item rs_1 could not be verified. Reason: Encrypted content could not be decrypted or parsed.",
    param: "input",
    type: "invalid_request_error",
  };
  const refused =
    (body: unknown, status = 400) =>
    () =>
      Response.json(body, { status });
  const events = (...list: object[]) =>
    new Response(
      list.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""),
      { headers: { "content-type": "text/event-stream" } },
    );
  const created = { response: { id: "resp_1" }, type: "response.created" };
  const completed = {
    response: { id: "resp_1", output: [] },
    type: "response.completed",
  };
  const answered = () => events(created, completed);

  // Indented, so a body the gateway parsed and wrote again would differ.
  const requestText = (input: unknown[]) =>
    JSON.stringify({ input, model: "a-model", stream: true }, null, 1);

  /** Sends one request per entry of `inputs` as one session, and returns what the provider was sent. */
  async function send(
    type: "chatgpt-account" | "openai" | "opencode-zen" | "x-ai",
    replies: (() => Response)[],
    {
      inputs = [history],
      sessionId,
    }: { inputs?: unknown[][]; sessionId: string },
  ) {
    const sent: { input: unknown[]; model: string }[] = [];
    const sentText: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const request = new Request(input, init);
        const bytes = Buffer.from(await request.arrayBuffer());
        expect(request.headers.get("content-length")).toBe(
          String(bytes.byteLength),
        );
        const text = (
          request.headers.get("content-encoding") === "zstd"
            ? zstdDecompressSync(bytes)
            : bytes
        ).toString("utf8");
        sentText.push(text);
        sent.push(JSON.parse(text) as (typeof sent)[number]);
        return (replies.shift() ?? answered)();
      }),
    );
    const gateway = gatewayWith({
      apiKey: "key",
      cacheIdentifier: type,
      id: AIProviderConfigId(type),
      type,
    });
    let status = 0;
    let text = "";
    for (const input of inputs) {
      const response = await gateway.request(
        `${AI_GATEWAY_API_PATH}${PROVIDERS_PATH}/${type}/responses`,
        {
          body: requestText(input),
          headers: {
            authorization: "Bearer internal-gateway-key",
            [CLIENT_TURN_SESSION_ID_HEADER]: sessionId,
          },
          method: "POST",
        },
      );
      status = response.status;
      text = await response.text();
    }
    return { sent, sentText, status, text };
  }

  it.each([
    ["OpenAI's code", "openai", refused({ error: openAIError })],
    [
      "OpenAI's error inside a gateway's message",
      "openai",
      refused({
        error: {
          code: 400,
          message: JSON.stringify({
            error: { ...openAIError, message: "Bad request" },
          }),
        },
      }),
    ],
    [
      "xAI, which gives no code",
      "x-ai",
      refused({
        code: "Client specified an invalid argument",
        error:
          "Could not decrypt the provided encrypted_content. Ensure the value is the unmodified encrypted_content from a previous response.",
      }),
    ],
    [
      "OpenCode Zen",
      "opencode-zen",
      refused({
        error: {
          message:
            "Error from provider (Console): Upstream request failed: [invalid_request_error] reasoning `encrypted_content` was not issued to this caller",
        },
      }),
    ],
    [
      "a ChatGPT account's error event after a 200",
      "chatgpt-account",
      () =>
        events(created, {
          error: openAIError,
          status: 400,
          type: "error",
        }),
    ],
    [
      "a failed response after a 200",
      "chatgpt-account",
      () =>
        events(created, {
          response: { error: openAIError, id: "resp_1", status: "failed" },
          type: "response.failed",
        }),
    ],
    [
      "a ChatGPT account's 400",
      "chatgpt-account",
      refused({ error: openAIError }),
    ],
  ] as const)(
    "sends the request again without it: %s",
    async (name, type, reply) => {
      const { sent, status, text } = await send(type, [reply], {
        sessionId: name,
      });

      expect(status).toBe(200);
      expect(text).toBe(await answered().text());
      expect(sent.map(({ input }) => input)).toEqual([history, historyWithout]);
      // Nothing else about the request differs, the model included.
      expect({ ...sent[1], input: [] }).toEqual({ ...sent[0], input: [] });
    },
  );

  it("passes on a second refusal", async () => {
    const reply = refused({ error: openAIError });
    const { sent, status } = await send("openai", [reply, reply, reply], {
      sessionId: "ses_twice",
    });

    expect(status).toBe(400);
    expect(sent).toHaveLength(2);
  });

  it("leaves out what was refused, and only that, for the rest of the session", async () => {
    const inputs = [history, [...history, newReasoning, call, result]];
    const { sent } = await send("openai", [refused({ error: openAIError })], {
      inputs,
      sessionId: "ses_refused",
    });
    const other = await send("openai", [], { inputs, sessionId: "ses_other" });

    expect(sent.map(({ input }) => input)).toEqual([
      history,
      historyWithout,
      [...historyWithout, newReasoning, callFields, result],
    ]);
    expect(other.sentText).toEqual(inputs.map(requestText));
  });

  it.each([
    [
      "another 400",
      refused({
        error: {
          code: "invalid_request_error",
          message: "Unknown parameter: 'input[0].encrypted_content'.",
        },
      }),
    ],
    [
      "the same words with another status",
      refused({ error: openAIError }, 500),
    ],
    [
      "an ordinary error event",
      () =>
        events(created, {
          error: { code: "server_error", message: "Try again" },
          type: "error",
        }),
    ],
    [
      "a refusal once output has begun",
      () =>
        events(
          created,
          { type: "response.output_text.delta" },
          {
            error: openAIError,
            type: "error",
          },
        ),
    ],
    [
      "a failed response whose instructions quote the refusal",
      () =>
        events(created, {
          response: {
            error: { code: "server_error", message: "Try again" },
            instructions: JSON.stringify(openAIError),
          },
          type: "response.failed",
        }),
    ],
  ])("passes %s through unsent again", async (name, reply) => {
    const { sent, status, text } = await send("openai", [reply], {
      sessionId: name,
    });

    expect(sent).toHaveLength(1);
    expect(status).toBe(reply().status);
    expect(text).toBe(await reply().text());
  });

  it("passes a refusal on when the request carries no reasoning to drop", async () => {
    const { sent, status } = await send(
      "openai",
      [refused({ error: openAIError })],
      { inputs: [[question]], sessionId: "ses_no_reasoning" },
    );

    expect(status).toBe(400);
    expect(sent).toHaveLength(1);
  });
});
