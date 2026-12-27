import { afterEach, expect, it, vi } from "vitest";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { clearCachedResults } from "../cache";
import { fetchModelsForVercel } from "./vercel";

const GPT = {
  id: "openai/gpt-6.2-sol",
  modelType: "language",
  name: "GPT-6.2 Sol",
  specification: { specificationVersion: "v4" },
};

const answer = (models: unknown[]) =>
  vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ models })));

const configOf = (id: string) =>
  ({
    apiKey: "key",
    cacheIdentifier: "vercel",
    id,
    type: "vercel",
  }) as AIGatewayProviderConfig.Type;

afterEach(() => {
  clearCachedResults();
  vi.unstubAllGlobals();
});

it("lists its models under the connection a key was added again as", async () => {
  answer([GPT]);
  (await fetchModelsForVercel(configOf("first"))).getOrThrow();

  const [model] = (await fetchModelsForVercel(configOf("second"))).getOrThrow();

  expect(model?.params.providerConfigId).toBe("second");
});

it("lists the other models beside one whose id names no author", async () => {
  answer([{ ...GPT, id: "unsplit" }, GPT]);

  const models = (await fetchModelsForVercel(configOf("first"))).getOrThrow();

  expect(models.map(({ providerId }) => providerId)).toEqual([GPT.id]);
});
