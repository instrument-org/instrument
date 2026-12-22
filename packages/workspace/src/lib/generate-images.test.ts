import {
  type AIGatewayImageModel,
  defaultImageModel,
  getImageModelFor,
  type ImageGenerationProviderType,
  knownImageModels,
  streamOpenRouterImage,
  TEST_IMAGE_MODEL_OVERRIDE_KEY,
} from "@instrument-org/ai-gateway";
import { OUR_IMAGE_MODELS, OUR_MODELS } from "@instrument-org/shared";
import { APICallError, generateImage } from "ai";
import { MockImageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { type WorkspaceConfig } from "../types";
import {
  generateBufferedImage,
  generateImageStream,
  ImageRefused,
} from "./generate-images";
import { type SelectedImageModel } from "./select-media-model";

vi.mock("@instrument-org/ai-gateway", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getImageModelFor: vi.fn(),
  streamOpenRouterImage: vi.fn(),
}));

vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  generateImage: vi.fn(),
}));

const workspaceConfig = {
  captureException: vi.fn(),
} as unknown as WorkspaceConfig;

const SESSION_ID = StoreId.newSessionId();

/** A kind of connection's model as the catalog lists it, or its first pick. */
function imageModel(
  providerType: ImageGenerationProviderType,
  id?: string,
): AIGatewayImageModel.Type {
  const known =
    knownImageModels(providerType).find((model) => model.id === id) ??
    defaultImageModel(providerType);
  return {
    id: known.id,
    maker: known.maker,
    name: known.name,
    params: known.params,
    uri: `${known.id}?provider=${providerType}&providerConfigId=cfg-1` as AIGatewayImageModel.Type["uri"],
  };
}

function callBuffered(
  configType: ImageGenerationProviderType,
  parameters?: Record<string, boolean | number | string>,
) {
  vi.mocked(generateImage).mockResolvedValue({
    images: [{ base64: "aGk=", mediaType: "image/png" }],
    // Always an array from the real call, one entry per request it made.
    responses: [],
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  } as unknown as Awaited<ReturnType<typeof generateImage>>);
  return generateBufferedImage({
    count: 1,
    parameters,
    prompt: "a cat",
    resolved: {
      config: { displayName: "Test", id: "cfg-1", type: configType },
      entry: imageModel(configType),
      model: { modelId: "test-model" },
      type: "image",
    } as unknown as Parameters<typeof generateBufferedImage>[0]["resolved"],
    sessionId: SESSION_ID,
    signal: new AbortController().signal,
    workspaceConfig,
  });
}

function lastAspectRatio() {
  const call = vi.mocked(generateImage).mock.calls.at(-1);
  return call?.[0].aspectRatio;
}

function lastProviderOptions() {
  const call = vi.mocked(generateImage).mock.calls.at(-1);
  return call?.[0].providerOptions;
}

/**
 * The image model Settings names, on a connection of the given kind; the
 * buffered call answers with an image.
 */
function mockImageModel(
  providerType: ImageGenerationProviderType,
  { config: extra, id }: { config?: Record<string, unknown>; id?: string } = {},
): SelectedImageModel {
  vi.mocked(getImageModelFor).mockImplementation(({ config, model }) =>
    Promise.resolve({
      config,
      entry: model,
      model: { modelId: model.id },
      type: "image",
    } as never),
  );
  vi.mocked(generateImage).mockResolvedValue({
    images: [{ base64: "aGk=", mediaType: "image/png" }],
    // Always an array from the real call, one entry per request it made.
    responses: [],
    usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
  } as unknown as Awaited<ReturnType<typeof generateImage>>);
  return {
    config: {
      displayName: "Test",
      id: "cfg-1",
      type: providerType,
      ...extra,
    } as SelectedImageModel["config"],
    model: imageModel(providerType, id),
  };
}

describe("generateBufferedImage parameter mapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("routes quality/background under the provider option key for the default model", async () => {
    const result = await callBuffered(OUR_MODELS.providerType, {
      background: "opaque",
      quality: "high",
    });

    expect(result.isOk()).toBe(true);
    expect(lastProviderOptions()).toEqual({
      openrouter: { background: "opaque", quality: "high" },
    });
    expect(lastAspectRatio()).toBeUndefined();
  });

  it("routes quality under the openai key for an openai provider config", async () => {
    await callBuffered("openai", { quality: "high" });

    expect(lastProviderOptions()).toEqual({ openai: { quality: "high" } });
  });

  it("passes aspectRatio as a standard param for models that support it", async () => {
    await callBuffered("openrouter", { aspectRatio: "16:9" });

    expect(lastAspectRatio()).toBe("16:9");
    expect(lastProviderOptions()).toEqual({
      openrouter: { quality: "medium" },
    });
  });

  it("drops parameters the selected model does not support", async () => {
    await callBuffered(OUR_MODELS.providerType, { aspectRatio: "16:9" });
    expect(lastAspectRatio()).toBeUndefined();
    expect(lastProviderOptions()).toEqual({
      openrouter: { quality: "medium" },
    });

    await callBuffered("openrouter", { aspectRatio: "8:1", quality: "high" });
    expect(lastAspectRatio()).toBeUndefined();
    expect(lastProviderOptions()).toEqual({ openrouter: { quality: "high" } });
  });

  it("drops values outside the model's allowed set", async () => {
    // Google's Gemini image config takes no 2:1, which OpenRouter's does.
    await callBuffered("google", { aspectRatio: "2:1" });
    expect(lastAspectRatio()).toBeUndefined();

    await callBuffered("google", { aspectRatio: "16:9" });
    expect(lastAspectRatio()).toBe("16:9");
  });

  // GPT Image takes a size and drops an aspect ratio with only a warning.
  it("sends an OpenAI key's aspect ratio as a size", async () => {
    await callBuffered("openai", { aspectRatio: "16:9" });

    const call = vi.mocked(generateImage).mock.calls.at(-1);
    expect(call?.[0].size).toBe("1536x864");
    expect(call?.[0].aspectRatio).toBeUndefined();
  });

  it("asks for medium quality and no aspect ratio when no parameters are given", async () => {
    await callBuffered(OUR_MODELS.providerType);

    expect(lastProviderOptions()).toEqual({
      openrouter: { quality: "medium" },
    });
    expect(lastAspectRatio()).toBeUndefined();
  });
});

async function collectStream(
  selected: SelectedImageModel,
  {
    parameters,
    signal = new AbortController().signal,
    sourceImages,
  }: {
    parameters?: Record<string, string>;
    signal?: AbortSignal;
    sourceImages?: Buffer[];
  } = {},
) {
  const chunks = [];
  for await (const chunk of generateImageStream({
    chatId: ChatIdSchema.parse("images"),
    count: 1,
    parameters,
    prompt: "a cat",
    selected,
    sessionId: SESSION_ID,
    signal,
    sourceImages,
    workspaceConfig,
    workspaceServerURL: "http://localhost" as never,
  })) {
    chunks.push(chunk);
  }
  return chunks;
}

describe("generateImageStream", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function streamCompleted() {
    vi.mocked(streamOpenRouterImage).mockImplementation(function* () {
      yield { base64: "data", index: 0, type: "partial" };
      yield {
        base64: "done",
        mediaType: "image/png",
        type: "completed",
        usage: { inputTokens: 5, outputTokens: 6, totalTokens: 11 },
      };
    } as never);
  }

  it("streams partial then final frames for Instrument's Auto", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType);
    streamCompleted();

    const chunks = await collectStream(selected);
    const values = chunks.map((chunk) => (chunk.isOk() ? chunk.value : null));

    expect(values.map((value) => value?.kind)).toEqual(["partial", "final"]);
    expect(values[0]?.images[0]?.base64).toBe("data");
    expect(values[1]?.usage).toEqual({
      inputTokens: 5,
      outputTokens: 6,
      totalTokens: 11,
    });
    expect(generateImage).not.toHaveBeenCalled();
  });

  it("asks the stream for the model Settings names", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType, {
      id: OUR_IMAGE_MODELS.chatgpt.id,
    });
    streamCompleted();

    await collectStream(selected);

    expect(vi.mocked(streamOpenRouterImage).mock.calls[0]?.[0]).toMatchObject({
      modelId: OUR_IMAGE_MODELS.chatgpt.id,
    });
  });

  it("makes Instrument's Nano Banana in one request", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType, {
      id: OUR_IMAGE_MODELS.nanoBanana.id,
    });

    const chunks = await collectStream(selected, {
      parameters: { aspectRatio: "16:9" },
    });

    expect(chunks.map((chunk) => chunk.isOk() && chunk.value.kind)).toEqual([
      "final",
    ]);
    expect(streamOpenRouterImage).not.toHaveBeenCalled();
    expect(lastAspectRatio()).toBe("16:9");
  });

  it("makes the image with exactly the model and connection Settings names", async () => {
    const selected = mockImageModel("openai", {
      id: "gpt-image-2.6-sunburst",
    });

    const [only] = await collectStream(selected);

    expect(getImageModelFor).toHaveBeenCalledOnce();
    expect(vi.mocked(getImageModelFor).mock.calls[0]?.[0]).toMatchObject({
      config: { id: "cfg-1", type: "openai" },
      model: { id: "gpt-image-2.6-sunburst" },
    });
    expect(only?.isOk() && only.value.modelId).toBe("gpt-image-2.6-sunburst");
  });

  it("names the model Instrument says made a buffered image", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType);
    vi.mocked(generateImage).mockResolvedValue({
      images: [{ base64: "aGk=", mediaType: "image/png" }],
      // The SDK's model id is the one it asked for; the header names the
      // one that answered.
      responses: [
        {
          headers: { "x-instrument-image-model": "openai/gpt-image-2.6-flare" },
          modelId: selected.model.id,
        },
      ],
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
    } as unknown as Awaited<ReturnType<typeof generateImage>>);

    // A source image keeps Instrument's image on the buffered path.
    const [only] = await collectStream(selected, {
      sourceImages: [Buffer.from("png")],
    });

    expect(only?.isOk() && only.value.modelIdServed).toBe(
      "openai/gpt-image-2.6-flare",
    );
  });

  it("keeps the quality Instrument says an image was generated at", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType);
    vi.mocked(streamOpenRouterImage).mockImplementation(function* () {
      yield {
        base64: "done",
        mediaType: "image/png",
        quality: "low",
        type: "completed",
      };
    } as never);

    const [only] = await collectStream(selected);

    expect(only?.isOk() && only.value.quality).toBe("low");
  });

  it("takes the quality asked of a provider of the person's own", async () => {
    const selected = mockImageModel("openai");

    const chunks = await collectStream(selected, {
      parameters: { quality: "high" },
    });

    expect(chunks[0]?.isOk() && chunks[0].value.quality).toBe("high");
  });

  it("defers to the buffered path when a test image override is present", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType, {
      config: { [TEST_IMAGE_MODEL_OVERRIDE_KEY]: {} },
    });

    const chunks = await collectStream(selected);

    expect(
      chunks.map((chunk) => (chunk.isOk() ? chunk.value.kind : "err")),
    ).toEqual(["final"]);
    expect(streamOpenRouterImage).not.toHaveBeenCalled();
    expect(generateImage).toHaveBeenCalled();
  });

  it("surfaces a stream error as a failed result", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType);
    vi.mocked(streamOpenRouterImage).mockImplementation(function* () {
      yield { message: "boom", type: "error" };
    } as never);

    const chunks = await collectStream(selected);

    expect(chunks.at(-1)?.isErr()).toBe(true);
    expect(workspaceConfig.captureException).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "throws",
      function* () {
        yield* [];
        throw new DOMException("This operation was aborted", "AbortError");
      },
    ],
    [
      "yields an error event",
      function* () {
        yield { message: "This operation was aborted", type: "error" };
      },
    ],
  ])(
    "ends without capturing when the stream %s after its own signal fires",
    async (_, stream) => {
      const selected = mockImageModel(OUR_MODELS.providerType);
      vi.mocked(streamOpenRouterImage).mockImplementation(stream as never);
      const controller = new AbortController();
      controller.abort();

      const chunks = await collectStream(selected, {
        signal: controller.signal,
      });

      expect(chunks.at(-1)?.isErr()).toBe(true);
      expect(workspaceConfig.captureException).not.toHaveBeenCalled();
    },
  );

  it("ends without capturing when the buffered call is stopped", async () => {
    const selected = mockImageModel("openai");
    vi.mocked(generateImage).mockRejectedValue(
      new DOMException("This operation was aborted", "AbortError"),
    );
    const controller = new AbortController();
    controller.abort();

    const chunks = await collectStream(selected, { signal: controller.signal });

    expect(chunks.at(-1)?.isErr()).toBe(true);
    expect(workspaceConfig.captureException).not.toHaveBeenCalled();
  });

  it("names the model and connection when the model fails", async () => {
    const selected = mockImageModel("google");
    vi.mocked(generateImage).mockRejectedValueOnce(new Error("quota"));

    const chunks = await collectStream(selected);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.isErr() && chunks[0].error).toMatchObject({
      message:
        "Failed to generate image with Nano Banana 2 Lite on Test: quota",
      type: "workspace-api-call-error",
    });
  });

  const spent = {
    code: "usage-limit-exceeded",
    resetsAt: "2026-10-23T09:12:00.000Z",
  } as const;

  it("reads a refusal off Instrument's buffered path and asks only once", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType);
    const doGenerate = vi.fn(() =>
      Promise.reject(
        new APICallError({
          message: "Too Many Requests",
          requestBodyValues: {},
          responseBody: JSON.stringify({ error: spent }),
          statusCode: 429,
          url: "http://localhost/images",
        }),
      ),
    );
    vi.mocked(getImageModelFor).mockImplementation(({ config, model }) =>
      Promise.resolve({
        config,
        entry: model,
        model: new MockImageModelV4({ doGenerate }),
        type: "image",
      } as never),
    );
    // The SDK's own call, since its retries are what a 429 meets.
    const { generateImage: sdkGenerateImage } =
      await vi.importActual<typeof import("ai")>("ai");
    vi.mocked(generateImage).mockImplementationOnce(sdkGenerateImage);

    // A source image keeps Instrument's image on the buffered path.
    const [only] = await collectStream(selected, {
      sourceImages: [Buffer.from("png")],
    });

    expect(only?.isErr() && only.error).toBeInstanceOf(ImageRefused);
    expect(doGenerate).toHaveBeenCalledOnce();
    expect(workspaceConfig.captureException).not.toHaveBeenCalled();
  });

  it("ends on Instrument's refusal with no other model to try", async () => {
    const selected = mockImageModel(OUR_MODELS.providerType);
    vi.mocked(streamOpenRouterImage).mockImplementation(function* () {
      yield { refusal: spent, type: "refused" };
    } as never);

    const chunks = await collectStream(selected);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.isErr() && chunks[0].error).toBeInstanceOf(ImageRefused);
    expect(chunks[0]?.isErr() && chunks[0].error).toMatchObject({
      refusal: spent,
    });
    expect(getImageModelFor).toHaveBeenCalledOnce();
    expect(workspaceConfig.captureException).not.toHaveBeenCalled();
  });
});

describe("an image request that fails", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  /** A provider's refusal, as the SDK raises it; asks for no wait between tries. */
  const refusal = (statusCode: number, body: object) =>
    new APICallError({
      message: "Refused",
      requestBodyValues: {},
      responseBody: JSON.stringify(body),
      responseHeaders: { "retry-after-ms": "0" },
      statusCode,
      url: "https://api.openai.com/v1/images/generations",
    });

  it.each([
    [
      "a spent balance",
      refusal(429, {
        error: { code: "insufficient_quota", message: "No credits" },
      }),
    ],
    ["a refused key", refusal(401, { error: { code: "invalid_api_key" } })],
  ])("fails on the first try on %s, unreported", async (_, error) => {
    const selected = mockImageModel("openai");
    vi.mocked(generateImage).mockRejectedValue(error);

    const [only] = await collectStream(selected);

    expect(only?.isErr()).toBe(true);
    expect(generateImage).toHaveBeenCalledOnce();
    expect(workspaceConfig.captureException).not.toHaveBeenCalled();
  });

  it.each([
    ["throttling", refusal(429, { error: { code: "rate_limit_exceeded" } })],
    ["the provider's own failure", refusal(500, { error: {} })],
  ])("tries again on %s", async (_, error) => {
    const selected = mockImageModel("openai");
    vi.mocked(generateImage).mockRejectedValueOnce(error);

    const [only] = await collectStream(selected);

    expect(only?.isOk()).toBe(true);
    expect(generateImage).toHaveBeenCalledTimes(2);
  });
});
