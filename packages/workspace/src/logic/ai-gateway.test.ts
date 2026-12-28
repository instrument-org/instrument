import { aiGatewayApp, resetConnectionPaces } from "@instrument-org/ai-gateway";
import { type AIGatewayProviderConfig } from "@instrument-org/ai-gateway/schemas";
import {
  AI_GATEWAY_API_PATH,
  AIProviderConfigIdSchema,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import http from "node:http";
import { type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";

import { spyOnReports } from "../test/helpers/report-spy";
import { aiGatewayFetchOf } from "./ai-gateway";

/** One request the stand-in provider was sent. */
interface Received {
  authorization: string | undefined;
  body: string;
  /** Resolves once the gateway has let go of the request. */
  closed: Promise<void>;
  path: string | undefined;
}

type Answer = (
  received: Received,
  response: http.ServerResponse,
  index: number,
) => void;

type Reader = ReadableStreamDefaultReader<Uint8Array>;

const servers: http.Server[] = [];

afterEach(() => {
  resetConnectionPaces();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/** A provider on loopback, each request answered by `answer`. */
async function standIn(answer: Answer) {
  const received: Received[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const entry: Received = {
        authorization: request.headers.authorization,
        body: Buffer.concat(chunks).toString(),
        closed: new Promise((resolve) => {
          response.on("close", () => resolve());
        }),
        path: request.url,
      };
      received.push(entry);
      answer(entry, response, received.length - 1);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  // A listening TCP server's address is an AddressInfo.
  const { port } = server.address() as AddressInfo;
  return { baseURL: `http://127.0.0.1:${port}`, received };
}

function sendEvents(response: http.ServerResponse, ...types: string[]) {
  for (const type of types) {
    response.write(`data: ${JSON.stringify({ type })}\n\n`);
  }
}

/** A Responses stream that says something and then waits, never ending. */
const answerAndWait: Answer = (_received, response) => {
  response.writeHead(200, { "content-type": "text/event-stream" });
  sendEvents(response, "response.created", "response.output_text.delta");
};

function gatewayOver(
  configs: AIGatewayProviderConfig.Type[],
  models: Omit<
    Parameters<typeof aiGatewayFetchOf>[0]["models"],
    "getAIProviderConfigs"
  > = {},
) {
  return aiGatewayFetchOf({
    aiGatewayApp,
    models: { getAIProviderConfigs: () => configs, ...models },
  });
}

/** Where the SDK addresses a config's provider, `path` after it. */
function routeOf(config: AIGatewayProviderConfig.Type, path: string) {
  return `http://ai-gateway.invalid${AI_GATEWAY_API_PATH}/providers/${config.id}${path}`;
}

/** A Responses request as the SDK sends it, with the key it is given. */
function responsesRequest(signal?: AbortSignal): RequestInit {
  return {
    body: JSON.stringify({ input: [], model: "m", stream: true }),
    headers: {
      authorization: "Bearer key-the-sdk-was-given",
      "content-type": "application/json",
    },
    method: "POST",
    signal,
  };
}

describe("our platform's streamed reply", () => {
  const ours = (baseURL: string) =>
    ({
      ...OUR_PROVIDER_CONFIG,
      apiKey: "account-token",
      baseURL,
    }) satisfies AIGatewayProviderConfig.Type;

  // The platform refuses the second request while the first streams, and asks
  // it to wait five seconds, longer than this test has: it goes only because
  // the first one's end made room.
  it.each<[string, (abort: AbortController, reader: Reader) => unknown]>([
    ["the caller aborts", (abort) => abort.abort()],
    ["the reader cancels the reply", (_abort, reader) => reader.cancel()],
  ])(
    "cancels the provider's request and lets the next one go when %s",
    async (_how, end) => {
      const { baseURL, received } = await standIn((entry, response, index) => {
        if (index === 0) {
          answerAndWait(entry, response, index);
        } else if (index === 1) {
          response.writeHead(429, {
            "content-type": "application/json",
            "retry-after": "5",
          });
          response.end('{"error":{"code":"concurrency-limit"}}');
        } else {
          response.writeHead(200, { "content-type": "application/json" });
          response.end("{}");
        }
      });
      const config = ours(baseURL);
      const fetch = gatewayOver([config]);
      const abort = new AbortController();
      const first = await fetch(
        routeOf(config, "/responses"),
        responsesRequest(abort.signal),
      );
      const reader = first.body?.getReader();
      if (!reader) {
        throw new Error("The reply has no body");
      }
      await reader.read();
      const second = fetch(routeOf(config, "/chat/completions"), {
        body: '{"messages":[]}',
        method: "POST",
      });
      await vi.waitFor(() => {
        expect(received).toHaveLength(2);
      });
      await received[1]?.closed;

      await end(abort, reader);

      await received[0]?.closed;
      expect((await second).status).toBe(200);
      expect(received[2]?.body).toBe('{"messages":[]}');
    },
  );
});

describe("a provider the person brought", () => {
  it("holds nothing over a refusal that says the balance is spent", async () => {
    const { baseURL, received } = await standIn((_entry, response) => {
      response.writeHead(429, {
        "content-type": "application/json",
        "retry-after": "30",
      });
      response.end('{"error":{"code":"insufficient_quota"}}');
    });
    const config = {
      apiKey: "sk-person",
      baseURL,
      cacheIdentifier: "openai",
      id: AIProviderConfigIdSchema.parse("openai"),
      type: "openai",
    } satisfies AIGatewayProviderConfig.Type;
    const fetch = gatewayOver([config]);
    const ask = () =>
      fetch(routeOf(config, "/chat/completions"), {
        body: "{}",
        method: "POST",
      });

    expect((await ask()).status).toBe(429);
    expect((await ask()).status).toBe(429);
    expect(received).toHaveLength(2);
  });
});

describe("a Responses stream asked for again", () => {
  // The first stream closes before saying anything, so the guard asks again,
  // and reports how the second attempt went.
  it("is reported canceled when the reader cancels the second", async () => {
    const reports = spyOnReports();
    const { baseURL, received } = await standIn((entry, response, index) => {
      if (index === 0) {
        response.writeHead(200, { "content-type": "text/event-stream" });
        sendEvents(response, "response.created");
        response.end();
        return;
      }
      answerAndWait(entry, response, index);
    });
    const config = {
      apiKey: "sk-person",
      baseURL,
      cacheIdentifier: "openai",
      id: AIProviderConfigIdSchema.parse("openai"),
      type: "openai",
    } satisfies AIGatewayProviderConfig.Type;
    const fetch = gatewayOver([config]);

    const response = await fetch(
      routeOf(config, "/responses"),
      responsesRequest(),
    );
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();

    await received[1]?.closed;
    expect(reports).toHaveBeenCalledWith(
      new Error("Responses stream ended without a terminal event"),
      expect.objectContaining({
        data: expect.objectContaining({ retry: "canceled" }),
      }),
    );
  });
});

describe("the provider's key", () => {
  it("is added in the gateway once an expired one is replaced, in place of the SDK's", async () => {
    const { baseURL, received } = await standIn((_received, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
    const configs: AIGatewayProviderConfig.Type[] = [
      {
        apiKey: "expired-token",
        baseURL,
        cacheIdentifier: "account",
        id: AIProviderConfigIdSchema.parse("account"),
        type: "openai",
      },
    ];
    const [config] = configs;
    if (!config) {
      throw new Error("no config");
    }
    const fetch = gatewayOver(configs, {
      refreshExpiredCredentials: (id) => {
        configs[0] = { ...config, apiKey: `fresh-token-for-${id}` };
        return Promise.resolve(true);
      },
    });

    const response = await fetch(routeOf(config, "/chat/completions"), {
      body: JSON.stringify({ messages: [], model: "m" }),
      headers: { authorization: "Bearer key-the-sdk-was-given" },
      method: "POST",
    });

    expect(response.status).toBe(200);
    expect(
      received.map(({ authorization, body, path }) => ({
        authorization,
        body,
        path,
      })),
    ).toMatchInlineSnapshot(`
      [
        {
          "authorization": "Bearer fresh-token-for-account",
          "body": "{"messages":[],"model":"m"}",
          "path": "/v1/chat/completions",
        },
      ]
    `);
  });

  it("is replaced and the request sent again when the provider refuses it", async () => {
    const { baseURL, received } = await standIn((entry, response) => {
      if (entry.authorization === "Bearer refused-token") {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(JSON.stringify({ error: { message: "expired" } }));
        return;
      }
      response.writeHead(200, { "content-type": "text/event-stream" });
      sendEvents(response, "response.created", "response.completed");
      response.end();
    });
    const configs: AIGatewayProviderConfig.Type[] = [
      {
        apiKey: "refused-token",
        baseURL,
        cacheIdentifier: "account",
        id: AIProviderConfigIdSchema.parse("account"),
        type: "openai",
      },
    ];
    const [config] = configs;
    if (!config) {
      throw new Error("no config");
    }
    const fetch = gatewayOver(configs, {
      replaceRefusedCredential: (_id, refusedKey) => {
        configs[0] = { ...config, apiKey: `after-${refusedKey}` };
        return Promise.resolve(true);
      },
    });

    const response = await fetch(
      routeOf(config, "/responses"),
      responsesRequest(),
    );

    expect(response.status).toBe(200);
    await response.text();
    expect(received.map(({ authorization }) => authorization)).toEqual([
      "Bearer refused-token",
      "Bearer after-refused-token",
    ]);
  });
});
