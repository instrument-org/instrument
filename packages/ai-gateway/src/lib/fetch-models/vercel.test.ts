import { afterEach, expect, it, vi } from "vitest";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { clearCachedResults } from "../cache";
import { fetchModelsForVercel } from "./vercel";

const listed = vi.hoisted(() => ({
  models: [] as { id: string; modelType: string; name: string }[],
}));
vi.mock("@ai-sdk/gateway", () => ({
  createGateway: () => ({
    getAvailableModels: () => Promise.resolve({ models: listed.models }),
  }),
}));

const GPT = {
  id: "openai/gpt-6.2-sol",
  modelType: "language",
  name: "GPT-6.2 Sol",
};

const configOf = (id: string) =>
  ({
    apiKey: "key",
    cacheIdentifier: "vercel",
    id,
    type: "vercel",
  }) as AIGatewayProviderConfig.Type;

afterEach(() => {
  clearCachedResults();
});

it.fails("lists its models under the connection a key was added again as", async () => {
  listed.models = [GPT];
  (await fetchModelsForVercel(configOf("first"))).getOrThrow();

  const [model] = (await fetchModelsForVercel(configOf("second"))).getOrThrow();

  expect(model?.params.providerConfigId).toBe("second");
});

it.fails("lists the other models beside one whose id names no author", async () => {
  listed.models = [{ ...GPT, id: "unsplit" }, GPT];

  const models = (await fetchModelsForVercel(configOf("first"))).getOrThrow();

  expect(models.map(({ providerId }) => providerId)).toEqual([GPT.id]);
});
