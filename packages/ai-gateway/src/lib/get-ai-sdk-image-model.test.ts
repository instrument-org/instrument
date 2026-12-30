import {
  type AIProviderConfigId,
  type AIProviderType,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { Result } from "typescript-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AIGatewayModelURI } from "../schemas/model-uri";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { TypedError } from "./errors";
import {
  fetchOpenRouterImageModels,
  parseOpenRouterImageModels,
} from "./fetch-models/openrouter-images";
import { getImageModelFor } from "./get-ai-sdk-image-model";
import {
  findImageModel,
  firstImageModelURI,
  listImageModels,
} from "./image-models";
import { MediaModelUnavailable } from "./media-models";

/** Reaches the gateway as the global `fetch` a test stubs. */
const gatewayFetch: typeof fetch = (input, init) =>
  globalThis.fetch(input, init);

vi.mock("./fetch-models/openrouter-images", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchOpenRouterImageModels: vi.fn(),
}));

function config<Type extends AIProviderType>(
  type: Type,
  id: string = type,
): AIGatewayProviderConfig.Type & { type: Type } {
  return {
    apiKey: "test-key",
    cacheIdentifier: `cache-${id}`,
    // A test id stands for whatever the store minted.
    id: id as AIProviderConfigId,
    type,
  };
}

const ours = config(OUR_PROVIDER_CONFIG.type, OUR_PROVIDER_CONFIG.id);

function uri(model: string, on: AIGatewayProviderConfig.Type) {
  return AIGatewayModelURI.Schema.parse(
    `${model}?provider=${on.type}&providerConfigId=${on.id}`,
  );
}

/** OpenRouter's images catalog, as `/images/models` answers it. */
const OPENROUTER_CATALOG = {
  data: [
    {
      architecture: {
        input_modalities: ["text", "image"],
        output_modalities: ["image"],
      },
      id: "openai/gpt-image-2.6-sunburst",
      name: "OpenAI: GPT Image 2.6 Sunburst",
      supported_parameters: {
        aspect_ratio: { type: "enum", values: ["1:1", "16:9", "auto"] },
        background: { type: "enum", values: ["auto", "transparent"] },
        n: { max: 10, min: 1, type: "range" },
        quality: { type: "enum", values: ["low", "high"] },
      },
    },
    {
      architecture: {
        input_modalities: ["text", "image"],
        output_modalities: ["image"],
      },
      id: "openai/gpt-image-2.6-sunburst:batch",
      name: "OpenAI: GPT Image 2.6 Sunburst (batch)",
    },
    {
      architecture: {
        input_modalities: ["image"],
        output_modalities: ["image"],
      },
      id: "recraft/remove-background",
      name: "Recraft: Remove Background",
    },
    { id: "unreadable" },
  ],
};

beforeEach(() => {
  vi.mocked(fetchOpenRouterImageModels).mockReset();
});

describe("parseOpenRouterImageModels", () => {
  it("lists the models a prompt makes a picture with, and the settings each takes", () => {
    const parsed = parseOpenRouterImageModels(OPENROUTER_CATALOG);

    expect(parsed.ok && parsed.value).toMatchInlineSnapshot(`
      [
        {
          "canonicalId": "gpt-image-2.6-sunburst",
          "id": "openai/gpt-image-2.6-sunburst",
          "maker": "openai",
          "name": "GPT Image 2.6 Sunburst",
          "params": {
            "aspectRatio": {
              "values": [
                "1:1",
                "16:9",
              ],
              "via": "standard",
            },
            "background": {
              "values": [
                "auto",
                "transparent",
              ],
              "via": "providerOption",
            },
            "quality": {
              "values": [
                "low",
                "high",
              ],
              "via": "providerOption",
            },
          },
        },
      ]
    `);
  });
});

describe("getImageModelFor", () => {
  it.each([
    [config("openai"), "gpt-image-2.6-sunburst"],
    [config("openrouter"), "google/gemini-3-pro-image"],
    [config("google"), "gemini-nano-banana-3"],
    [ours, "instrument/nano-banana"],
    [config("grok-account"), "grok-imagine-image-2.0"],
  ] as const)("asks $type for the model it names", async (on, id) => {
    const resolved = await getImageModelFor({
      config: on,
      model: {
        id,
        maker: "test",
        name: id,
        params: {},
        uri: uri(`test/${id}`, on),
      },
      gatewayFetch,
    });

    expect(resolved.model.modelId).toBe(id);
  });
});

describe("firstImageModelURI", () => {
  it.each([
    {
      configs: [config("claude-account"), ours],
      expected:
        "instrument/auto-image?provider=instrument&providerConfigId=instrument",
      what: "Instrument's Auto with nothing else that makes images",
    },
    {
      configs: [config("claude-account"), ours, config("google")],
      expected:
        "google/gemini-3.1-flash-lite-image?provider=google&providerConfigId=google",
      what: "the person's own key before Instrument",
    },
    {
      configs: [config("x-ai"), config("openrouter")],
      expected:
        "openai/gpt-image-2.6-flare?provider=openrouter&providerConfigId=openrouter",
      what: "the person's own keys in their order",
    },
    {
      configs: [
        config("grok-account", "grok-1"),
        config("grok-account", "grok-2"),
      ],
      expected:
        "x-ai/grok-imagine-image-2.0?provider=grok-account&providerConfigId=grok-1",
      what: "the first of two accounts of a kind",
    },
    {
      configs: [config("claude-account")],
      expected: undefined,
      what: "nothing when nothing makes images",
    },
  ])("picks $what", ({ configs, expected }) => {
    expect(firstImageModelURI(configs)).toBe(expected);
  });
});

describe("findImageModel", () => {
  it("takes the connection the setting names, of two of a kind", async () => {
    const second = config("grok-account", "grok-2");
    const found = await findImageModel({
      configs: [config("grok-account", "grok-1"), second],
      uri: uri("x-ai/grok-imagine-image-2.0", second),
    });

    expect(found.ok && found.value.config.id).toBe("grok-2");
  });

  it("finds the model the setting names on a connection that runs several", async () => {
    const openai = config("openai");
    const found = await findImageModel({
      configs: [openai],
      uri: uri("openai/gpt-image-2.6-sunburst", openai),
    });

    expect(found.ok && found.value.model.id).toBe("gpt-image-2.6-sunburst");
  });

  it("refuses a model whose connection is not on, naming both", async () => {
    const found = await findImageModel({
      configs: [config("openrouter")],
      uri: uri("instrument/auto-image", ours),
    });

    expect(!found.ok && found.error).toBeInstanceOf(MediaModelUnavailable);
    expect(!found.ok && found.error).toMatchObject({
      connection: "Instrument",
      model: "Auto",
      provider: "instrument",
      reason: "connection",
    });
  });

  it("reads OpenRouter's models and their settings off its catalog", async () => {
    const openrouter = config("openrouter");
    vi.mocked(fetchOpenRouterImageModels).mockResolvedValue(
      parseOpenRouterImageModels(OPENROUTER_CATALOG) as never,
    );

    const found = await findImageModel({
      configs: [openrouter],
      uri: uri("openai/gpt-image-2.6-sunburst", openrouter),
    });
    const gone = await findImageModel({
      configs: [openrouter],
      uri: uri("openai/gpt-image-2.6-flare", openrouter),
    });

    expect(found.ok && found.value.model.params.quality?.values).toEqual([
      "low",
      "high",
    ]);
    expect(!gone.ok && gone.error.reason).toBe("not-listed");
  });

  it("still tries a model OpenRouter's catalog can't be read for", async () => {
    const openrouter = config("openrouter");
    vi.mocked(fetchOpenRouterImageModels).mockResolvedValue(
      Result.error(new TypedError.Fetch("offline")) as never,
    );

    const found = await findImageModel({
      configs: [openrouter],
      uri: uri("openai/gpt-image-2.6-sunburst", openrouter),
    });

    expect(found.ok && found.value.model).toMatchObject({
      id: "openai/gpt-image-2.6-sunburst",
      params: {},
    });
  });
});

describe("listImageModels", () => {
  it("names what replaced an older version on the same connection", async () => {
    const listed = await listImageModels(config("google"));

    expect(
      listed.ok &&
        listed.value.flatMap((model) =>
          model.replacedBy ? [`${model.name} > ${model.replacedBy}`] : [],
        ),
    ).toMatchInlineSnapshot(`
      [
        "Nano Banana 2.1 > gemini-nano-banana-3",
        "Nano Banana 2 > gemini-nano-banana-3",
      ]
    `);
  });

  it("serves OpenRouter's last list while its catalog can't be read", async () => {
    const openrouter = config("openrouter");
    const kept = new Map<string, unknown>();
    const cache = {
      read: (key: string) => kept.get(key) as never,
      write: (key: string, models: unknown) => kept.set(key, models),
    };
    vi.mocked(fetchOpenRouterImageModels).mockResolvedValueOnce(
      parseOpenRouterImageModels(OPENROUTER_CATALOG) as never,
    );
    await listImageModels(openrouter, { cache });
    vi.mocked(fetchOpenRouterImageModels).mockResolvedValueOnce(
      Result.error(new TypedError.Fetch("offline")) as never,
    );

    const listed = await listImageModels(openrouter, { cache });

    expect(listed.ok && listed.value.map((model) => model.name)).toEqual([
      "GPT Image 2.6 Sunburst",
    ]);
  });
});
