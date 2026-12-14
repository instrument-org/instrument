import {
  AIProviderConfigIdSchema,
  OUR_MODELS,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { describe, expect, it } from "vitest";

import { AIGatewayModel } from "../schemas/model";
import { AIGatewayModelURI } from "../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { addHeuristicTags } from "./add-heuristic-tags";
import { demoteSupersededModels } from "./demote-superseded-models";
import { demoteVariantsOfListedModels } from "./demote-variants-of-listed-models";

const mockConfig: AIGatewayProviderConfig.Type = {
  apiKey: "NOT_NEEDED",
  cacheIdentifier: OUR_MODELS.cacheIdentifier,
  id: OUR_PROVIDER_CONFIG.id,
  // A provider no default pattern names, so only the id's own tags show.
  type: "together",
};

function createMockModel(
  providerId: string,
  existingTags: AIGatewayModel.ModelTag[] = [],
): AIGatewayModel.Type {
  const [author = "test-author", rawCanonicalId = providerId] =
    providerId.split("/");
  const canonicalId = AIGatewayModel.CanonicalIdSchema.parse(rawCanonicalId);
  const params = {
    provider: "openrouter" as const,
    providerConfigId: mockConfig.id,
  };
  return {
    author,
    canonicalId,
    features: [],
    name: canonicalId,
    params,
    providerId: AIGatewayModel.ProviderIdSchema.parse(providerId),
    providerName: "Test Provider",
    tags: existingTags,
    uri: AIGatewayModelURI.fromModel({ author, canonicalId, params }),
  };
}

describe("addHeuristicTags", () => {
  const testCases: {
    expected: AIGatewayModel.ModelTag[];
    modelId: string;
  }[] = [
    { expected: ["legacy"], modelId: "gpt-4.1" },
    { expected: ["legacy"], modelId: "gpt-4-turbo" },
    { expected: ["coding", "legacy"], modelId: "gpt-5" },
    { expected: ["coding", "legacy"], modelId: "gpt-5.1" },
    { expected: ["coding", "legacy"], modelId: "gpt-5.1-codex" },
    { expected: ["coding", "legacy"], modelId: "gpt-5.1-codex-max" },
    { expected: ["coding", "legacy"], modelId: "gpt-5.2" },
    { expected: ["coding", "legacy"], modelId: "gpt-5.3-codex" },
    { expected: ["coding"], modelId: "gpt-5.4" },
    { expected: ["coding"], modelId: "gpt-5.4-mini" },
    { expected: ["coding"], modelId: "gpt-5.4-nano" },
    // Pro and Fast keep their tags here; `demoteVariantsOfListedModels` is
    // what takes them away, and it needs the rest of the provider's list.
    { expected: ["coding"], modelId: "gpt-5.4-pro" },
    { expected: [], modelId: "gpt-5.4-image-2" },
    { expected: ["coding", "recommended"], modelId: "gpt-5.5" },
    { expected: ["coding", "recommended"], modelId: "gpt-5.5-pro" },
    { expected: ["coding", "recommended"], modelId: "gpt-5.6-luna" },
    { expected: ["coding", "recommended"], modelId: "gpt-5.6-terra" },
    { expected: ["coding", "recommended"], modelId: "gpt-5.6-sol" },
    { expected: ["coding", "recommended"], modelId: "gpt-5.6-sol-pro" },
    { expected: ["coding", "recommended"], modelId: "gpt-5.6-luna-pro" },
    { expected: ["coding", "recommended"], modelId: "gpt-6" },
    { expected: ["coding", "recommended"], modelId: "gpt-10" },
    { expected: [], modelId: "gpt-oss-120b" },
    // OpenAI's reasoning line, retired. Legacy whichever provider serves it,
    // and `mockConfig` is OpenRouter.
    { expected: ["legacy"], modelId: "o1" },
    { expected: ["legacy"], modelId: "o3-mini" },
    { expected: ["legacy"], modelId: "o4-mini-high" },
    { expected: [], modelId: "olmo-3-32b" },
    { expected: ["legacy"], modelId: "claude-3-opus" },
    { expected: ["legacy"], modelId: "claude-3-sonnet" },
    { expected: ["legacy"], modelId: "claude-3.5-haiku" },
    { expected: ["coding", "legacy"], modelId: "claude-sonnet-4" },
    { expected: ["coding", "legacy"], modelId: "claude-sonnet-4.5" },
    { expected: ["coding", "legacy"], modelId: "claude-sonnet-4.6" },
    {
      expected: ["coding", "recommended", "default"],
      modelId: "claude-sonnet-5",
    },
    { expected: ["coding", "recommended"], modelId: "claude-sonnet-5.5" },
    { expected: ["coding", "recommended"], modelId: "claude-sonnet-6" },
    { expected: ["coding", "legacy"], modelId: "claude-haiku-4" },
    { expected: ["coding", "legacy"], modelId: "claude-haiku-4.2" },
    // Haiku is a generation behind the Claude 5 lineup, so it stays pickable
    // without being put forward.
    { expected: ["coding"], modelId: "claude-haiku-4.5" },
    { expected: ["coding", "recommended"], modelId: "claude-haiku-5" },
    { expected: ["coding", "legacy"], modelId: "claude-opus-4.6" },
    { expected: ["coding", "legacy"], modelId: "claude-opus-4.7" },
    { expected: ["coding", "legacy"], modelId: "claude-opus-4.8" },
    { expected: ["coding", "recommended"], modelId: "claude-opus-5" },
    { expected: ["coding", "recommended"], modelId: "claude-opus-5-fast" },
    { expected: ["coding", "recommended"], modelId: "claude-fable-5" },
    { expected: ["coding", "recommended"], modelId: "claude-fable-6" },
    { expected: ["legacy"], modelId: "gemini-2-flash" },
    { expected: ["legacy"], modelId: "gemini-2.5-pro" },
    { expected: ["legacy"], modelId: "gemini-2.5-flash" },
    { expected: ["coding", "recommended"], modelId: "gemini-3" },
    { expected: ["coding", "recommended"], modelId: "gemini-3-pro" },
    { expected: ["coding", "recommended"], modelId: "gemini-3-flash-preview" },
    { expected: [], modelId: "gemini-3-pro-image" },
    { expected: ["coding", "recommended"], modelId: "gemini-3.1-pro-preview" },
    { expected: ["coding", "recommended"], modelId: "gemini-3.1-flash-lite" },
    { expected: [], modelId: "gemini-3.1-flash-live-preview" },
    { expected: ["coding", "recommended"], modelId: "gemini-3.5-flash" },
    { expected: ["coding", "recommended"], modelId: "gemini-3.7-flash" },
    { expected: ["coding", "recommended"], modelId: "gemini-4" },
    { expected: ["coding", "recommended"], modelId: "gemini-4-neon" },
    { expected: ["coding"], modelId: "gemini-4-argon" },
    { expected: [], modelId: "grok-3" },
    { expected: [], modelId: "grok-4" },
    { expected: [], modelId: "grok-4.3" },
    { expected: [], modelId: "grok-4.20" },
    { expected: ["coding", "recommended"], modelId: "grok-4.5" },
    { expected: ["coding", "recommended"], modelId: "grok-4.6" },
    { expected: ["coding", "recommended"], modelId: "grok-5" },
    // Grok Build is its own line at 0.1 while Grok is at 4.6, and it is old
    // enough that nothing should put it forward.
    { expected: [], modelId: "grok-build-0.1" },
    { expected: [], modelId: "grok-imagine-image-2.0" },
    { expected: [], modelId: "glm-4.7" },
    { expected: [], modelId: "glm-4.1v-9b-thinking" },
    { expected: [], modelId: "glm-5" },
    { expected: [], modelId: "glm-5.1" },
    { expected: [], modelId: "glm-5v-turbo" },
    { expected: ["coding", "recommended"], modelId: "glm-5.2" },
    { expected: ["coding", "recommended"], modelId: "glm-5.3" },
    { expected: ["coding", "recommended"], modelId: "glm-5.3-flash" },
    { expected: [], modelId: "kimi-k2" },
    { expected: [], modelId: "kimi-k2.5" },
    { expected: ["coding", "recommended"], modelId: "kimi-k2.6" },
    { expected: ["coding", "recommended"], modelId: "kimi-k2.7-code" },
    { expected: ["coding", "recommended"], modelId: "kimi-k3" },
    { expected: [], modelId: "minimax-m2" },
    { expected: [], modelId: "minimax-m2.7" },
    { expected: ["coding", "recommended"], modelId: "minimax-m3" },
    { expected: [], modelId: "qwen3-coder" },
    { expected: [], modelId: "qwen3-coder-next" },
    { expected: [], modelId: "qwen-3-coder-480b" },
    { expected: [], modelId: "qwen3.6-plus" },
    { expected: ["coding", "recommended"], modelId: "qwen3.7-max" },
    { expected: ["coding", "recommended"], modelId: "qwen3.8-max" },
    // An id spelling out its weights is one size of a published release, so
    // it keeps `coding` and loses the recommendation.
    { expected: ["coding"], modelId: "qwen3.8-2.4t-a95b" },
    { expected: ["coding"], modelId: "qwen3.8-27b" },
    { expected: ["coding"], modelId: "qwen3.8-235b-a22b" },
    { expected: [], modelId: "deepseek-v3.2" },
    { expected: ["coding", "recommended"], modelId: "deepseek-v4-pro" },
    {
      expected: ["coding", "recommended"],
      modelId: "deepseek-v4-flash-0731",
    },
    { expected: [], modelId: "deepseek-v4-flash-vision-exp" },
    { expected: [], modelId: "devstral-2512" },
  ].map(({ expected, modelId }) => ({
    expected: expected.map((tag) => AIGatewayModel.ModelTagSchema.parse(tag)),
    modelId,
  }));

  it.each(testCases)(
    "should return $expected for $modelId",
    ({ expected, modelId }) => {
      const model = createMockModel(modelId);
      const result = addHeuristicTags(model, mockConfig);
      expect(result.tags).toEqual(expected);
    },
  );

  it("should add default tag for openai provider defaults", () => {
    const openaiConfig: AIGatewayProviderConfig.Type = {
      apiKey: "NOT_NEEDED",
      cacheIdentifier: "openai",
      id: AIProviderConfigIdSchema.parse("openai"),
      type: "openai",
    };
    const tagsOf = (id: string) =>
      addHeuristicTags(createMockModel(id), openaiConfig).tags;
    expect(tagsOf("openai/gpt-6.1-sol")).toContain("default");
    expect(tagsOf("openai/gpt-6.1-sol-pro")).not.toContain("default");
    expect(tagsOf("openai/gpt-5.6-terra")).not.toContain("default");
  });

  it.each([
    {
      canonicalIds: ["gpt-6.1-sol", "gpt-6-sol", "gpt-5.6-sol"],
      type: "chatgpt-account",
    },
    {
      canonicalIds: [
        "claude-sonnet-5.5",
        "claude-sonnet-5",
        "claude-sonnet-4.6",
      ],
      type: "claude-account",
    },
  ] as const)(
    "should add default tag to every release of the line on $type",
    ({ canonicalIds, type }) => {
      const config: AIGatewayProviderConfig.Type = {
        apiKey: "NOT_NEEDED",
        cacheIdentifier: type,
        id: AIProviderConfigIdSchema.parse(type),
        type,
      };
      const tagsOf = (id: string) =>
        addHeuristicTags(createMockModel(id), config).tags;
      for (const id of canonicalIds) {
        expect(tagsOf(id)).toContain("default");
      }
      expect(tagsOf("gpt-6-luna")).not.toContain("default");
      expect(tagsOf("claude-opus-5.5")).not.toContain("default");
    },
  );

  it("should add default tag for anthropic provider defaults", () => {
    const anthropicConfig: AIGatewayProviderConfig.Type = {
      apiKey: "NOT_NEEDED",
      cacheIdentifier: "anthropic",
      id: AIProviderConfigIdSchema.parse("anthropic"),
      type: "anthropic",
    };
    const model = createMockModel("anthropic/claude-sonnet-5");
    const result = addHeuristicTags(model, anthropicConfig);
    expect(result.tags).toContain("default");
  });

  it("should add default tag for z-ai provider defaults", () => {
    const zAiConfig: AIGatewayProviderConfig.Type = {
      apiKey: "NOT_NEEDED",
      cacheIdentifier: "z-ai",
      id: AIProviderConfigIdSchema.parse("z-ai"),
      type: "z-ai",
    };
    const model = createMockModel("z-ai/glm-5.3");
    const result = addHeuristicTags(model, zAiConfig);
    expect(result.tags).toContain("default");
  });

  it("should add default tag to every Sonnet on an anthropic key", () => {
    const anthropicConfig: AIGatewayProviderConfig.Type = {
      apiKey: "NOT_NEEDED",
      cacheIdentifier: "anthropic",
      id: AIProviderConfigIdSchema.parse("anthropic"),
      type: "anthropic",
    };
    const tagsOf = (id: string) =>
      addHeuristicTags(createMockModel(id), anthropicConfig).tags;
    expect(tagsOf("anthropic/claude-sonnet-5.5")).toContain("default");
    expect(tagsOf("anthropic/claude-fable-5.1")).not.toContain("default");
  });

  it("should add default tag to every numbered GLM on Workers AI", () => {
    const workersAiConfig: AIGatewayProviderConfig.Type = {
      apiKey: "NOT_NEEDED",
      baseURL: "https://api.cloudflare.com/client/v4/accounts/abc/ai/v1",
      cacheIdentifier: "workers-ai",
      id: AIProviderConfigIdSchema.parse("workers-ai"),
      type: "openai-compatible",
    };
    const tagsOf = (id: string) =>
      addHeuristicTags(createMockModel(id), workersAiConfig).tags;
    expect(tagsOf("z-ai/glm-5.3")).toContain("default");
    expect(tagsOf("z-ai/glm-5.3-flash")).not.toContain("default");
  });

  it("should add default tag for google provider defaults", () => {
    const googleConfig: AIGatewayProviderConfig.Type = {
      apiKey: "NOT_NEEDED",
      cacheIdentifier: "google",
      id: AIProviderConfigIdSchema.parse("google"),
      type: "google",
    };
    const tagsOf = (id: string) =>
      addHeuristicTags(createMockModel(id), googleConfig).tags;
    expect(tagsOf("google/gemini-3.8-flash")).toContain("default");
    expect(tagsOf("google/gemini-3.8-flash-tts")).not.toContain("default");
    expect(tagsOf("google/gemini-3.5-flash-lite")).not.toContain("default");
    expect(tagsOf("google/gemini-4-neon")).toContain("default");
    expect(tagsOf("google/gemini-4-hydrogen")).not.toContain("default");
  });

  it.each([
    {
      config: {
        apiKey: "NOT_NEEDED",
        cacheIdentifier: "openai",
        id: AIProviderConfigIdSchema.parse("openai"),
        type: "openai",
      } satisfies AIGatewayProviderConfig.Type,
      providerId: "openai/gpt-5.3-codex",
    },
    {
      config: {
        apiKey: "NOT_NEEDED",
        cacheIdentifier: "openai-compatible",
        id: AIProviderConfigIdSchema.parse("openai-compatible"),
        type: "openai-compatible",
      } satisfies AIGatewayProviderConfig.Type,
      providerId: "openai-compatible/gpt-5-codex",
    },
  ])(
    "should not recommend or default codex models for $config.type",
    ({ config, providerId }) => {
      const model = createMockModel(providerId);
      const result = addHeuristicTags(model, config);
      expect(result.tags).not.toContain("recommended");
      expect(result.tags).not.toContain("default");
      expect(result.tags).toContain("coding");
    },
  );

  it("should return default, recommended, and coding tags for instrument author", () => {
    const model = createMockModel(OUR_MODELS.text.id);
    const result = addHeuristicTags(model, mockConfig);
    expect(result.tags).toEqual(["recommended", "coding", "default"]);
  });

  it("should preserve existing tags and add heuristic tags", () => {
    const model = createMockModel("test-author/gpt-5.5", ["new"]);
    const result = addHeuristicTags(model, mockConfig);
    expect(result.tags).toEqual(["new", "coding", "recommended"]);
  });
});

describe("the default a provider's list leads with", () => {
  // Lists as each provider served them, run through the same rules
  // `fetchModels` applies to a whole list.
  it.each([
    {
      ids: [
        "claude-opus-5.5",
        "claude-fable-5.1",
        "claude-sonnet-5.5",
        "claude-haiku-4.5",
        "claude-sonnet-5",
        "claude-opus-5",
        "claude-fable-5",
        "claude-opus-4.8",
        "claude-sonnet-4.6",
      ],
      expected: "claude-sonnet-5.5",
      type: "claude-account",
    },
    {
      ids: [
        "gpt-6.1-sol",
        "gpt-6-astra",
        "gpt-6-sol",
        "gpt-6-luna",
        "gpt-5.6-sol",
        "gpt-5.6-terra",
        "gpt-5.6-luna",
      ],
      expected: "gpt-6.1-sol",
      type: "chatgpt-account",
    },
    {
      ids: [
        "grok-4.20-0309-non-reasoning",
        "grok-4.20-0309-reasoning",
        "grok-4.20-multi-agent-0309",
        "grok-4.3",
        "grok-4.5",
        "grok-4.6",
        "grok-4.7",
        "grok-build-0.1",
      ],
      expected: "grok-4.7",
      type: "grok-account",
    },
    {
      ids: [
        "claude-sonnet-4",
        "claude-sonnet-4.5",
        "claude-sonnet-4.6",
        "claude-sonnet-5",
        "claude-sonnet-5.5",
        "claude-opus-5.5",
      ],
      expected: "claude-sonnet-5.5",
      type: "anthropic",
    },
    {
      ids: [
        "gpt-5.6-terra",
        "gpt-5.6-sol",
        "gpt-6-sol",
        "gpt-6-sol-pro",
        "gpt-6.1-sol",
        "gpt-6.1-sol-pro",
        "gpt-6-luna",
        "gpt-6-astra",
      ],
      expected: "gpt-6.1-sol",
      type: "openai",
    },
    {
      ids: [
        "gemini-3.1-pro-preview",
        "gemini-3.5-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.7-flash",
        "gemini-3.8-flash",
        "gemini-3.8-flash-tts",
      ],
      expected: "gemini-3.8-flash",
      type: "google",
    },
    {
      ids: [
        "gemini-3.7-pro",
        "gemini-3.8-flash",
        "gemini-4-argon",
        "gemini-4-carbon",
        "gemini-4-hydrogen",
        "gemini-4-neon",
      ],
      expected: "gemini-4-neon",
      type: "google",
    },
    {
      ids: [
        "glm-4.7",
        "glm-5",
        "glm-5.3",
        "glm-5.3-flash",
        "glm-5.3-flashx",
        "glm-5.4",
      ],
      expected: "glm-5.4",
      type: "z-ai",
    },
    {
      ids: ["inkling-2-small", "oss-120b", "3.8-27b"],
      expected: "oss-120b",
      type: "cerebras",
    },
  ] as const)("on $type is $expected alone", ({ expected, ids, type }) => {
    const config: AIGatewayProviderConfig.Type = {
      apiKey: "NOT_NEEDED",
      cacheIdentifier: type,
      id: AIProviderConfigIdSchema.parse(type),
      type,
    };
    const models = demoteSupersededModels(
      demoteVariantsOfListedModels(
        ids.map((id) => addHeuristicTags(createMockModel(id), config)),
      ),
    );
    expect(
      models
        .filter((model) => model.tags.includes("default"))
        .map((model) => model.canonicalId),
    ).toEqual([expected]);
  });

  it.each(["openrouter", "vercel"] as const)(
    "on %s is the newest Sonnet and the newest GPT Sol",
    (type) => {
      const config: AIGatewayProviderConfig.Type = {
        apiKey: "NOT_NEEDED",
        cacheIdentifier: type,
        id: AIProviderConfigIdSchema.parse(type),
        type,
      };
      const ids = [
        "glm-5.3-flashx-legal",
        "glm-5.3-flashx",
        "gpt-6.1-terra",
        "gpt-6.1-sol-pro",
        "gpt-6.1-sol",
        "claude-sonnet-5.5",
        "gpt-6-sol",
        "claude-sonnet-5",
        "claude-sonnet-latest",
        "gpt-sol-latest",
      ];
      const models = demoteSupersededModels(
        demoteVariantsOfListedModels(
          ids.map((id) => addHeuristicTags(createMockModel(id), config)),
        ),
      );
      expect(
        models
          .filter((model) => model.tags.includes("default"))
          .map((model) => model.canonicalId),
      ).toEqual(["gpt-6.1-sol", "claude-sonnet-5.5"]);
    },
  );
});
