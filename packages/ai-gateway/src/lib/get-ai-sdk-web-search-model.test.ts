import { generateText } from "ai";
import { afterEach, expect, it, vi } from "vitest";

import { AIGatewayModel } from "../schemas/model";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { getAISDKWebSearchModel } from "./get-ai-sdk-web-search-model";

/** Reaches the gateway as the global `fetch` a test stubs. */
const gatewayFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

afterEach(() => {
  vi.unstubAllGlobals();
});

it("asks OpenRouter to search with its web search tool", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body) as Record<string, unknown>);
    return Promise.resolve(
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            index: 0,
            message: { content: "found", role: "assistant" },
          },
        ],
        id: "gen-1",
        model: "openrouter/auto",
        usage: { completion_tokens: 1, prompt_tokens: 1, total_tokens: 2 },
      }),
    );
  });
  const config = {
    apiKey: "test-key",
    cacheIdentifier: "test",
    // Branded id; a bare string is fine for this test.
    id: "openrouter",
    type: "openrouter",
  } as AIGatewayProviderConfig.Type & { type: "openrouter" };
  const callingModel = AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId: "claude-haiku-5.5",
    features: ["inputText", "outputText", "tools"],
    name: "Claude Haiku 5.5",
    params: { provider: "anthropic", providerConfigId: "anthropic" },
    providerId: "claude-haiku-5.5",
    providerName: "Anthropic",
    tags: [],
    uri: "anthropic/claude-haiku-5.5?provider=anthropic&providerConfigId=anthropic",
  });

  const search = await getAISDKWebSearchModel({
    callingModel,
    config,
    gatewayFetch,
  });
  if (!search.ok) {
    throw search.error;
  }
  await generateText({
    model: search.value.model,
    prompt: "who won",
    providerOptions: search.value.providerOptions,
    tools: search.value.tools,
  });

  expect(bodies[0]?.tools).toEqual([{ type: "openrouter:web_search" }]);
  expect(bodies[0]?.plugins).toBeUndefined();
});
