/**
 * A stop over the real request path: `fetchAISDKModel` -> the provider's own
 * SDK -> the gateway in process -> `fetch` over loopback HTTP, to a server
 * that answers the way our platform does while a provider holds the request
 * in its queue.
 */
import { aiGatewayApp } from "@instrument-org/ai-gateway";
import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import http from "node:http";
import { type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type AnyActorRef, createActor, waitFor } from "xstate";

import { ChatWrites } from "../lib/chat-writes";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { ChatIdSchema } from "../schemas/chat-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { TOOLS } from "../tools/all";
import { aiGatewayFetchOf } from "./ai-gateway";
import { setAIGatewayFetch } from "./ai-gateway-fetch";
import { llmRequestLogic } from "./llm-request";

describe("llmRequestLogic stopped while the provider holds the request", () => {
  let server: http.Server;

  beforeAll(async () => {
    // Headers, then only the keep-alive comments a queued request streams.
    server = http.createServer((request, response) => {
      request.resume();
      response.writeHead(200, { "content-type": "text/event-stream" });
      const timer = setInterval(() => {
        response.write(": OPENROUTER PROCESSING\n\n");
      }, 10);
      response.on("close", () => clearInterval(timer));
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo; // a listening TCP server's address is an AddressInfo
    setAIGatewayFetch(
      aiGatewayFetchOf({
        aiGatewayApp,
        models: {
          getAIProviderConfigs: () => [
            {
              ...OUR_PROVIDER_CONFIG,
              apiKey: "account-token",
              baseURL: `http://127.0.0.1:${port}`,
            },
          ],
        },
      }),
    );
  });

  afterAll(() => {
    setAIGatewayFetch(undefined);
    server.closeAllConnections();
    server.close();
  });

  it("leaves no rejection unhandled when a chat-completions request is stopped while queued", async () => {
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);

    // Not one of OpenAI's, so it goes through the OpenRouter provider's chat
    // path rather than Responses.
    const model = createMockAIGatewayModel({
      author: "anthropic",
      canonicalId: "claude-sonnet-4.5",
      provider: OUR_PROVIDER_CONFIG.type,
      providerConfigId: OUR_PROVIDER_CONFIG.id,
      providerId: "anthropic/claude-sonnet-4.5",
    });
    const { chatId, services } = createMockChatConfig(
      ChatIdSchema.parse("stop-queued"),
      {
        catalog: [model],
        model,
      },
    );
    const sessionId = StoreId.newSessionId();
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(0),
      id: sessionId,
    });
    const contextId = StoreId.newMessageId();
    const context: SessionMessage.ContextWithParts = {
      id: contextId,
      metadata: {
        agentName: "main",
        createdAt: new Date(0),
        realRole: "user",
        sessionId,
      },
      parts: [
        {
          metadata: {
            createdAt: new Date(0),
            id: StoreId.newPartId(),
            messageId: contextId,
            sessionId,
          },
          text: "Plan a picnic.",
          type: "text",
        },
      ],
      role: "session-context",
    };

    const stop = new AbortController();
    const actor = createActor(llmRequestLogic, {
      input: {
        agent: {
          agentTools: {},
          getMessages: () => Promise.resolve([context]),
          getTools: () => Promise.resolve(Object.values(TOOLS)),
          name: "instrument",
          onFinish: () => Promise.resolve(),
          onJoin: () => Promise.resolve(),
          onStart: () => Promise.resolve(),
          shouldContinue: () => Promise.resolve(true),
          systemPrompt: () => "You are a helpful assistant.",
        },
        model,
        self: {
          // Stopped a moment after the first keep-alive arrives, as a person
          // would while the reply has not started.
          send: vi.fn(() => {
            setTimeout(() => stop.abort("manual"), 50);
          }),
        } as unknown as AnyActorRef,
        services, // the request only sends to it
        sessionId,
        stepCount: 1,
        stop: stop.signal,
        chatId,
      },
    });
    actor.start();
    const snapshot = await waitFor(actor, (state) => state.status !== "active");
    await new Promise((resolve) => setImmediate(resolve));
    process.off("unhandledRejection", onRejection);

    expect(snapshot.output?.message.metadata.error).toMatchObject({
      kind: "aborted",
      reason: "manual",
    });
    expect(rejections).toEqual([]);
  });
});
