import { aiGatewayApp } from "@instrument-org/ai-gateway";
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
import { type HostedLeases } from "../types";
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

const servers: http.Server[] = [];

afterEach(() => {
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

/** Leases granted at once, each release recorded. */
function leases() {
  const release = vi.fn<HostedLeases["release"]>();
  const hostedLimiter: HostedLeases = {
    acquire: () => Promise.resolve({ lease: "lease-1" }),
    release,
  };
  return { hostedLimiter, release };
}

function gatewayOver(
  configs: AIGatewayProviderConfig.Type[],
  workspaceConfig: Omit<
    Parameters<typeof aiGatewayFetchOf>[0]["workspaceConfig"],
    "appVersion" | "getAIProviderConfigs"
  > = {},
) {
  return aiGatewayFetchOf({
    aiGatewayApp,
    workspaceConfig: {
      appVersion: "0.0.0-test",
      getAIProviderConfigs: () => configs,
      ...workspaceConfig,
    },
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

  it("cancels the provider's request and frees its slot when the caller aborts", async () => {
    const { baseURL, received } = await standIn(answerAndWait);
    const config = ours(baseURL);
    const { hostedLimiter, release } = leases();
    const fetch = gatewayOver([config], { hostedLimiter });
    const abort = new AbortController();

    const response = await fetch(
      routeOf(config, "/responses"),
      responsesRequest(abort.signal),
    );
    const reader = response.body?.getReader();
    await reader?.read();
    expect(release).not.toHaveBeenCalled();
    abort.abort();

    await received[0]?.closed;
    expect(release).toHaveBeenCalledWith({ lease: "lease-1" });
  });

  it("cancels the provider's request and frees its slot when the reader cancels the reply", async () => {
    const { baseURL, received } = await standIn(answerAndWait);
    const config = ours(baseURL);
    const { hostedLimiter, release } = leases();
    const fetch = gatewayOver([config], { hostedLimiter });

    const response = await fetch(
      routeOf(config, "/responses"),
      responsesRequest(),
    );
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();

    await received[0]?.closed;
    expect(release).toHaveBeenCalledWith({ lease: "lease-1" });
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
