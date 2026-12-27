import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AIGatewayProviderConfig } from "../schemas/provider-config";
import { workersAiTestOpenAiCompatBaseUrl } from "../test/workers-ai-fixtures";
import { clearCachedResults } from "./cache";
import { fetchModelsForProvider } from "./fetch-models";

type Listed = Record<string, unknown>;

const byId = (id: string): Listed => ({ created: 1_780_000_000, id });

/**
 * Each provider's own reader, with the shape it lists models in and the field
 * that names one. Google's is in `fetch-models/google.test.ts`.
 */
const PROVIDERS: Record<
  string,
  {
    baseURL?: string;
    ids: [string, string];
    listedIn: "data" | "models";
    model: (id: string) => Listed;
    named?: string;
    type?: string;
  }
> = {
  anthropic: {
    ids: ["claude-opus-5-1", "claude-new-6"],
    listedIn: "data",
    model: byId,
  },
  "chatgpt-account": {
    ids: ["gpt-5.6", "gpt-6"],
    listedIn: "models",
    model: (slug) => ({ slug }),
    named: "slug",
  },
  openai: { ids: ["gpt-5.6", "gpt-6"], listedIn: "data", model: byId },
  "openai-compatible": {
    baseURL: "https://models.example.test/v1",
    ids: ["qwen-4", "new-model"],
    listedIn: "data",
    model: byId,
  },
  "opencode-zen": { ids: ["gpt-5.6", "gpt-6"], listedIn: "data", model: byId },
  openrouter: {
    ids: ["openai/gpt-5.6", "openai/gpt-6"],
    listedIn: "data",
    model: (id) => ({
      architecture: {
        input_modalities: ["text"],
        output_modalities: ["text"],
        tokenizer: "GPT",
      },
      created: 1_780_000_000,
      description: "A model",
      id,
      name: id,
      supported_parameters: ["tools"],
    }),
  },
  vercel: {
    ids: ["openai/gpt-5.6", "openai/gpt-6"],
    listedIn: "models",
    model: (id) => ({
      id,
      modelType: "language",
      name: id,
      specification: { modelId: id, provider: "p", specificationVersion: "v4" },
    }),
  },
  "workers-ai": {
    baseURL: workersAiTestOpenAiCompatBaseUrl,
    ids: ["@cf/zai-org/glm-5.3-flash", "@cf/example/new"],
    listedIn: "data",
    model: (id) => ({
      created: 1_780_000_000,
      description: id,
      id,
      input_modalities: ["text"],
      name: id,
      output_modalities: ["text"],
      supported_features: ["tools"],
    }),
    type: "openai-compatible",
  },
  "x-ai": { ids: ["grok-5", "grok-6"], listedIn: "models", model: byId },
};

/** What a provider that lists `models` comes to, with what was reported. */
async function listing(
  name: string,
  models: (provider: (typeof PROVIDERS)[string]) => Listed[],
) {
  const provider = PROVIDERS[name];
  if (!provider) {
    throw new Error(`no provider ${name}`);
  }
  vi.mocked(fetch).mockResolvedValue(
    Response.json({ [provider.listedIn]: models(provider) }),
  );
  const reported: string[] = [];
  const result = await fetchModelsForProvider(
    AIGatewayProviderConfig.Schema.parse({
      apiKey: "test-key",
      ...(provider.baseURL && { baseURL: provider.baseURL }),
      cacheIdentifier: name,
      id: name,
      type: provider.type ?? name,
    }),
    {
      captureException: (error) => {
        reported.push(String(error));
      },
      modelCache: { read: () => undefined, write: () => undefined },
    },
  );
  return { listed: result.getOrNull()?.map((m) => m.providerId), reported };
}

describe("a provider's list with a model that can't be read", () => {
  beforeEach(() => {
    clearCachedResults();
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(Object.keys(PROVIDERS))(
    "keeps the rest of %s's, and reports the one left out",
    async (name) => {
      const { listed, reported } = await listing(
        name,
        ({ ids, model, named = "id" }) => {
          const { [named]: _, ...nameless } = model("nameless");
          return [model(ids[0]), nameless, model(ids[1])];
        },
      );

      expect(listed?.toSorted()).toEqual(PROVIDERS[name]?.ids.toSorted());
      expect(reported).toEqual([
        expect.stringContaining("Dropped 1 of 3 models"),
      ]);
    },
  );

  it("costs only the model whose id the reader can't take apart", async () => {
    const { listed, reported } = await listing("vercel", ({ model }) => [
      model("openai/gpt-6"),
      model("no-maker"),
    ]);

    expect(listed).toEqual(["openai/gpt-6"]);
    expect(reported).toEqual([
      "Error: Dropped 1 of 2 models from vercel, the first no-maker: Invalid model ID for vercel: no-maker",
    ]);
  });

  it("fails the list when no model in it can be read", async () => {
    const { listed, reported } = await listing("openai", () => [
      { renamed: "gpt-6" },
    ]);

    expect(listed).toBeUndefined();
    expect(reported).toEqual(["Error: Failed to validate models from openai"]);
  });
});
