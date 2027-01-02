import { fetchAISDKModel } from "@instrument-org/ai-gateway";
import { generateText, streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { TOOLS_FOR_MODEL_OUTPUT } from "../tools/all";
import * as chatSettings from "./chat-settings";
import { turnRequest } from "./turn-request";

it("asks at the effort the turn was sent with, whatever the chat's is by then", async () => {
  const model = createMockAIGatewayModel({
    author: "anthropic",
    canonicalId: "claude-sonnet-5-6",
    provider: "claude-account",
    providerId: "claude-sonnet-5-6",
    reasoning: {
      defaultEffort: "medium",
      efforts: ["low", "medium", "high"],
      enabledByDefault: true,
      mandatory: false,
    },
  });
  const at = (effort: string) => ({
    effort,
    model: model.canonicalId,
    provider: model.params.provider,
  });
  vi.spyOn(chatSettings, "chatModelChoice").mockResolvedValue(at("high"));
  const effortAsked = async (
    choice?: Parameters<typeof turnRequest>[0]["choice"],
  ) =>
    (
      await turnRequest({
        aiSDKModel: new MockLanguageModelV4({
          modelId: model.providerId,
          provider: "claude-account",
        }),
        chatId: ChatIdSchema.parse("turn-request-test"),
        choice,
        model,
        sessionId: StoreId.newSessionId(),
        tools: {},
      })
    ).providerOptions;

  expect(JSON.stringify(await effortAsked(at("low")))).toContain(
    '"effort":"low"',
  );
  // Its defaults, which a Claude account is sent no level for.
  expect(JSON.stringify(await effortAsked(null))).not.toContain('"effort"');
  expect(JSON.stringify(await effortAsked())).toContain('"effort":"high"');
});

it("lets a Claude account start commands and reads beside a search, and no edit", async () => {
  const model = createMockAIGatewayModel();
  const { chatId } = createMockChatConfig(ChatIdSchema.parse("test"), {
    model,
  });
  const { providerOptions } = await turnRequest({
    aiSDKModel: new MockLanguageModelV4({ provider: "claude-account" }),
    chatId,
    model,
    sessionId: StoreId.newSessionId(),
    tools: TOOLS_FOR_MODEL_OUTPUT,
  });
  const together = providerOptions["claude-account"]?.startsTogether;
  expect(together).toEqual(
    expect.arrayContaining(["bash", "read_file", "web_fetch"]),
  );
  expect(together).not.toContain("write_file");
  expect(together).not.toContain("edit_file");
});

it("sends an Anthropic key the same tools whether or not the request streams", async () => {
  const model = createMockAIGatewayModel({
    author: "anthropic",
    canonicalId: "claude-sonnet-5.6",
    provider: "anthropic",
    providerId: "claude-sonnet-5-6",
  });
  const { chatId, services } = createMockChatConfig(
    ChatIdSchema.parse("same-tools"),
    { catalog: [model], model },
  );
  const sent: unknown[] = [];
  const { models } = services;
  const fetched = await fetchAISDKModel({
    captureException: () => undefined,
    configs: models.getAIProviderConfigs(),
    gatewayFetch: async (_input, init) => {
      // A Messages request, whose tools are all this reads.
      const body = (await new Response(init?.body).json()) as {
        tools: unknown;
      };
      sent.push(body.tools);
      return new Response("{}", { status: 400 });
    },
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI: model.uri,
  });
  if (!fetched.ok) {
    throw fetched.error;
  }
  const { tools } = await turnRequest({
    aiSDKModel: fetched.value,
    chatId,
    model,
    sessionId: StoreId.newSessionId(),
    tools: TOOLS_FOR_MODEL_OUTPUT,
  });
  const asked = {
    maxRetries: 0,
    model: fetched.value,
    prompt: "Hello",
    tools,
  };
  await streamText({ ...asked, onError: () => undefined }).consumeStream();
  await expect(generateText(asked)).rejects.toThrow();

  const [streamed, whole] = sent;
  expect(streamed).toHaveLength(Object.keys(TOOLS_FOR_MODEL_OUTPUT).length);
  expect(whole).toEqual(streamed);
});
