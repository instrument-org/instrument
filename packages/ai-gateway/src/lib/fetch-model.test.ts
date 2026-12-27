import { beforeEach, describe, expect, it, vi } from "vitest";

import { AIGatewayModel } from "../schemas/model";
import { AIGatewayModelURI } from "../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { fetchModel } from "./fetch-model";
import { type ModelCache } from "./model-cache";

const { fetchAndParseAnthropicModels } = vi.hoisted(() => ({
  fetchAndParseAnthropicModels: vi.fn(),
}));

vi.mock("./fetch-models/anthropic", () => ({ fetchAndParseAnthropicModels }));

function AIProviderConfigId(id: string): AIGatewayProviderConfig.Type["id"] {
  // Branded ID; a bare string is fine for this test.
  return id as AIGatewayProviderConfig.Type["id"];
}

const config: AIGatewayProviderConfig.Type = {
  apiKey: "test-key",
  cacheIdentifier: "anthropic",
  id: AIProviderConfigId("anthropic"),
  type: "anthropic",
};

const MODEL_URI = AIGatewayModelURI.Schema.parse(
  `anthropic/claude?provider=anthropic&providerConfigId=${config.id}`,
);
const OTHER_MODEL_URI = AIGatewayModelURI.Schema.parse(
  `anthropic/other?provider=anthropic&providerConfigId=${config.id}`,
);

// The fetcher is mocked, so only `uri` matters to the resolution under test.
// Whole models even so: the fetch path drops what it cannot represent on the
// way past, so a stand-in missing half its fields never reaches the end.
function model(name: string, uri: AIGatewayModel.Type["uri"]) {
  return AIGatewayModel.Schema.parse({
    author: "anthropic",
    canonicalId: name,
    features: ["inputText", "outputText", "tools"],
    name,
    params: { provider: config.type, providerConfigId: config.id },
    providerId: `anthropic/${name}`,
    providerName: "Anthropic",
    tags: [],
    uri,
  });
}

const FETCHED = [model("claude", MODEL_URI)];
const CACHED = [model("claude-cached", MODEL_URI)];

function createMemoryCache(seed?: AIGatewayModel.Type[]): ModelCache {
  const store = new Map<string, AIGatewayModel.Type[]>();
  if (seed) {
    store.set(config.cacheIdentifier, seed);
  }
  return {
    read: (id) => store.get(id),
    write: (id, models) => store.set(id, models),
  };
}

const captureException = vi.fn();

describe("fetchModel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves from the cache without going to the provider", async () => {
    const result = await fetchModel({
      captureException,
      configs: [config],
      modelCache: createMemoryCache(CACHED),
      modelURI: MODEL_URI,
    });

    expect(result.getOrNull()).toEqual(CACHED[0]);
    expect(fetchAndParseAnthropicModels).not.toHaveBeenCalled();
  });

  it("fetches when the cache is cold", async () => {
    fetchAndParseAnthropicModels.mockResolvedValue(FETCHED);

    const result = await fetchModel({
      captureException,
      configs: [config],
      modelCache: createMemoryCache(),
      modelURI: MODEL_URI,
    });

    expect(result.getOrNull()).toEqual(FETCHED[0]);
    expect(fetchAndParseAnthropicModels).toHaveBeenCalledOnce();
  });

  it("fetches when the cache holds other models but not this one", async () => {
    fetchAndParseAnthropicModels.mockResolvedValue([
      ...FETCHED,
      model("other", OTHER_MODEL_URI),
    ]);

    const result = await fetchModel({
      captureException,
      configs: [config],
      modelCache: createMemoryCache(CACHED),
      modelURI: OTHER_MODEL_URI,
    });

    expect(result.getOrNull()).toMatchObject({ uri: OTHER_MODEL_URI });
    expect(fetchAndParseAnthropicModels).toHaveBeenCalledOnce();
  });

  it("answers not listed when neither the cache nor the provider has the model", async () => {
    fetchAndParseAnthropicModels.mockResolvedValue(FETCHED);

    const result = await fetchModel({
      captureException,
      configs: [config],
      modelCache: createMemoryCache(),
      modelURI: OTHER_MODEL_URI,
    });

    expect(result.error?.type).toBe("gateway-not-listed-error");
  });

  it.each([
    { cached: true, name: "in the cached list" },
    { cached: false, name: "in a list just fetched" },
  ])(
    "answers with the newer release of a model dropped $name",
    async ({ cached }) => {
      const uriOf = (id: string) =>
        AIGatewayModelURI.Schema.parse(
          `anthropic/${id}?provider=anthropic&providerConfigId=${config.id}`,
        );
      const listed = [model("claude-opus-5.6", uriOf("claude-opus-5.6"))];
      fetchAndParseAnthropicModels.mockResolvedValue(listed);

      const result = await fetchModel({
        captureException,
        configs: [config],
        modelCache: createMemoryCache(cached ? listed : undefined),
        modelURI: uriOf("claude-opus-5.5"),
      });

      expect(result.getOrNull()).toMatchObject({ uri: listed[0]?.uri });
      expect(fetchAndParseAnthropicModels).toHaveBeenCalledTimes(
        cached ? 0 : 1,
      );
    },
  );

  describe("a URI another computer chose", () => {
    // The same model, named through a connection this computer does not have.
    const THEIRS = AIGatewayModelURI.Schema.parse(
      "anthropic/claude?provider=anthropic&providerConfigId=their-anthropic",
    );
    const routes = () => {
      const table: Record<string, string> = {};
      return {
        read: () => table,
        remember: vi.fn((key: string, id: string) => {
          table[key] = id;
        }),
        table,
        unavailable: () => new Set<string>(),
      };
    };

    it("goes through this computer's connection of the kind, and remembers it", async () => {
      const modelRoutes = routes();

      const result = await fetchModel({
        captureException,
        configs: [config],
        modelCache: createMemoryCache(FETCHED),
        modelRoutes,
        modelURI: THEIRS,
      });

      expect(result.getOrNull()).toEqual(FETCHED[0]);
      expect(modelRoutes.table).toEqual({ "anthropic:claude": config.id });
      expect(fetchAndParseAnthropicModels).not.toHaveBeenCalled();
    });

    it("fetches the kind's list when nothing of it is cached", async () => {
      fetchAndParseAnthropicModels.mockResolvedValue(FETCHED);

      const result = await fetchModel({
        captureException,
        configs: [config],
        modelCache: createMemoryCache(),
        modelURI: THEIRS,
      });

      expect(result.getOrNull()).toEqual(FETCHED[0]);
    });

    it("says its own connection is missing when nothing here reaches it", async () => {
      const result = await fetchModel({
        captureException,
        configs: [{ ...config, type: "openrouter" }],
        modelCache: createMemoryCache(FETCHED),
        modelURI: THEIRS,
      });

      expect(result.error?.cause).toEqual(
        new Error("Provider config for their-anthropic not found"),
      );
    });
  });
});
