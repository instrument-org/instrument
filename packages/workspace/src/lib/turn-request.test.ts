import { fetchAISDKModel } from "@instrument-org/ai-gateway";
import { type WorkspaceServerURL } from "@instrument-org/shared";
import { generateText, streamText } from "ai";
import { expect, it } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { TOOLS_FOR_MODEL_OUTPUT } from "../tools/all";
import { turnRequest } from "./turn-request";
import { getWorkspaceConfig } from "./workspace-config";

it("sends an Anthropic key the same tools whether or not the request streams", async () => {
  const model = createMockAIGatewayModel({
    author: "anthropic",
    canonicalId: "claude-sonnet-5.6",
    provider: "anthropic",
    providerId: "claude-sonnet-5-6",
  });
  const chatId = ChatIdSchema.parse("same-tools");
  createMockChatConfig(chatId, { catalog: [model], model });
  const sent: unknown[] = [];
  const config = getWorkspaceConfig();
  const fetched = await fetchAISDKModel({
    captureException: () => undefined,
    configs: config.getAIProviderConfigs(),
    fetch: async (_input, init) => {
      // A Messages request, whose tools are all this reads.
      const body = (await new Response(init?.body).json()) as {
        tools: unknown;
      };
      sent.push(body.tools);
      return new Response("{}", { status: 400 });
    },
    modelCache: config.modelCache,
    modelRoutes: config.modelRoutes,
    modelURI: model.uri,
    workspaceServerURL: "http://localhost" as WorkspaceServerURL, // never reached: `fetch` above answers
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
