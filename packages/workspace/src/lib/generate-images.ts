import {
  type AIGatewayImageModel,
  type AIGatewayProviderConfig,
  type AISDKImageModelResult,
  CLIENT_SESSION_ID_HEADER,
  connectionName,
  getImageModelFor,
  IMAGE_MODEL_HEADER,
  IMAGE_QUALITY_HEADER,
  type ImageGenerationProviderType,
  type ImageProviderConfig,
  namesSameModel,
  planRefusalIn,
  resolveImageParameters,
  streamOpenRouterImage,
  TEST_IMAGE_MODEL_OVERRIDE_KEY,
} from "@instrument-org/ai-gateway";
import {
  APP_NAME,
  OUR_IMAGE_MODELS,
  OUR_MODELS,
  type PlanRefusal,
  type WorkspaceServerURL,
} from "@instrument-org/shared";
import {
  APICallError,
  generateImage,
  type ImageModelMiddleware,
  NoImageGeneratedError,
  wrapImageModel,
} from "ai";
import { err, ok, ResultAsync } from "neverthrow";
import { setTimeout as sleep } from "node:timers/promises";

import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { type WorkspaceConfig } from "../types";
import { recordActivity } from "./activity/record";
import { classifyProviderError } from "./classify-provider-error";
import { TypedError } from "./errors";
import {
  MAX_RETRY_AFTER_MS,
  readRetryHeaders,
  retryDelayMs,
} from "./provider-retry";
import { type SelectedImageModel } from "./select-media-model";

/**
 * Our platform turned an image away for the account's plan: no plan that
 * covers it, or its usage spent until a reset. The person's to resolve, so
 * it is never reported as a failure of ours.
 */
export class ImageRefused extends Error {
  readonly refusal: PlanRefusal;
  readonly type = "workspace-image-refused-error";

  constructor(refusal: PlanRefusal) {
    super(`${APP_NAME} refused the image: ${refusal.code}`);
    this.refusal = refusal;
  }
}

// Loose agent-supplied image parameters. Validated and routed per selected
// model by resolveImageParameters; unsupported knobs are dropped.
type ImageGenerationParameters = Record<string, boolean | number | string>;

interface ImageStreamChunk {
  // The parameters actually forwarded to the model, after dropping unsupported
  // ones -- what the UI should show as applied rather than merely requested.
  appliedParameters: ImageGenerationParameters;
  config: AIGatewayProviderConfig.Type;
  images: { base64: string; mediaType: string }[];
  kind: "final" | "partial";
  modelId: string;
  /**
   * What the provider reports having served, recorded only when that is a
   * different model from the one asked for. Same rule as a text turn: the SDK
   * fills its response metadata with the requested id when a provider reports
   * nothing, so an equal id is not evidence of anything.
   */
  modelIdServed?: string;
  /**
   * The quality the image was generated at: what Instrument's platform said
   * it settled on, or the quality the request asked a provider for.
   */
  quality?: string;
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

/** The quality an image was generated at, by what said so, if anything did. */
function generatedQuality(
  said: string | undefined,
  applied: ImageGenerationParameters,
) {
  return (
    said ?? (typeof applied.quality === "string" ? applied.quality : undefined)
  );
}

type ResolvedImageModel = AISDKImageModelResult & {
  config: ImageProviderConfig;
  entry: AIGatewayImageModel.Type;
};

/**
 * Instrument's image models whose request streams its frames as it draws:
 * Auto and ChatGPT images. Nano Banana goes through the API's own request,
 * which reshapes it and sets the resolution, and answers once.
 */
const STREAMED_IMAGE_MODEL_IDS: ReadonlySet<string> = new Set([
  OUR_IMAGE_MODELS.auto.id,
  OUR_IMAGE_MODELS.chatgpt.id,
]);

function appliedParametersFrom({
  aspectRatio,
  providerParams,
}: {
  aspectRatio?: `${number}:${number}`;
  providerParams: ImageGenerationParameters;
}): ImageGenerationParameters {
  return aspectRatio
    ? { ...providerParams, aspectRatio }
    : { ...providerParams };
}

/**
 * The served id when it names a different model from the one requested, and
 * nothing when it does not. Absent means no evidence rather than "the same",
 * because a provider that reports nothing is indistinguishable here from one
 * that confirms the request.
 */
function servedModelId(
  requestedModelId: string,
  reportedModelId: string | undefined,
): string | undefined {
  return reportedModelId && !namesSameModel(requestedModelId, reportedModelId)
    ? reportedModelId
    : undefined;
}

const SOURCE_IMAGE_LIMITS: Partial<
  Record<ImageGenerationProviderType, number>
> = {
  // FLUX.1 schnell only makes pictures from text.
  fireworks: 0,
  "grok-account": 5,
  "x-ai": 5,
};

/**
 * Reads our platform's refusal off the request that met it. The SDK retries a
 * 429 by its status, which a spent plan answers with too, and then wraps what
 * it last got in an error that no longer carries the response.
 */
const readRefusal: ImageModelMiddleware = {
  specificationVersion: "v4",
  wrapGenerate: async ({ doGenerate }) => {
    try {
      return await doGenerate();
    } catch (error) {
      const refusal = APICallError.isInstance(error)
        ? planRefusalIn(error.responseBody)
        : undefined;
      throw refusal ? new ImageRefused(refusal) : error;
    }
  },
};

// Buffered (non-streaming) generation from an already-resolved image model.
export async function generateBufferedImage({
  count,
  parameters,
  prompt,
  resolved,
  sessionId,
  signal,
  sourceImages,
  workspaceConfig,
}: {
  count: number;
  parameters?: ImageGenerationParameters;
  prompt: string;
  resolved: ResolvedImageModel;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  sourceImages?: Buffer[];
  workspaceConfig: WorkspaceConfig;
}) {
  const { config, entry, model } = resolved;

  if (sourceImages && sourceImages.length > 0) {
    const maxSourceImages = SOURCE_IMAGE_LIMITS[config.type];
    if (
      maxSourceImages !== undefined &&
      sourceImages.length > maxSourceImages
    ) {
      const provider = config.displayName ?? config.type;
      return err(
        new TypedError.ProviderLimitation(
          maxSourceImages === 0
            ? `The ${provider} image model makes pictures from text only and takes no source images.`
            : `The ${provider} provider supports at most ${maxSourceImages} source image${maxSourceImages === 1 ? "" : "s"} per request, but ${sourceImages.length} were provided.`,
        ),
      );
    }
  }

  // An image is made inside a turn, so every request here groups with the turn
  // that asked for it.
  const headers = { [CLIENT_SESSION_ID_HEADER]: sessionId };

  return ResultAsync.fromPromise(
    (async () => {
      // Validate agent params against the selected model's capabilities and
      // route them: aspectRatio as a standard AI SDK param, the rest under the
      // provider's own options key. Unsupported knobs are dropped.
      const { aspectRatio, namespace, providerParams, size } =
        resolveImageParameters({
          model: entry,
          parameters,
          providerType: config.type,
        });
      const providerOptions =
        Object.keys(providerParams).length > 0
          ? { [namespace]: providerParams }
          : undefined;

      const imageResult = await withImageRetries(
        () =>
          generateImage({
            abortSignal: signal,
            aspectRatio,
            headers,
            // Retried by `withImageRetries`, which leaves alone a refusal no
            // retry changes.
            maxRetries: 0,
            model:
              config.type === OUR_MODELS.providerType
                ? wrapImageModel({ middleware: readRefusal, model })
                : model,
            n: count,
            prompt:
              sourceImages && sourceImages.length > 0
                ? { images: sourceImages, text: prompt }
                : prompt,
            providerOptions,
            size,
          }),
        signal,
      );

      const appliedParameters = appliedParametersFrom({
        aspectRatio,
        providerParams,
      });
      return {
        appliedParameters,
        config,
        images: imageResult.images,
        modelId: model.modelId,
        modelIdServed: servedModelId(
          model.modelId,
          imageResult.responses[0]?.headers?.[IMAGE_MODEL_HEADER] ??
            imageResult.responses[0]?.modelId,
        ),
        quality: generatedQuality(
          imageResult.responses[0]?.headers?.[IMAGE_QUALITY_HEADER],
          appliedParameters,
        ),
        usage: imageResult.usage,
      };
    })(),
    (generationError): ImageRefused | TypedError.APICall => {
      if (generationError instanceof ImageRefused) {
        return generationError;
      }
      const message = `Failed to generate image with ${entry.name} on ${connectionName(config)}: ${generationError instanceof Error ? generationError.message : "Unknown error"}`;
      const responseBody = APICallError.isInstance(generationError)
        ? generationError.responseBody
        : undefined;
      const error = new TypedError.APICall(message, {
        cause: generationError,
        responseBody,
      });
      // A stop through the call's own signal is the person's choice, and a
      // refusal the provider named (no credit, a refused key, throttling) is
      // the person's account's, not a failure to report.
      if (
        !NoImageGeneratedError.isInstance(generationError) &&
        !signal.aborted &&
        classifyProviderError(generationError).kind === "unknown"
      ) {
        workspaceConfig.captureException(error);
      }
      return error;
    },
  );
}

/** Attempts after the first, as the AI SDK gives a call by default. */
const IMAGE_RETRIES = 2;

/** The first wait between attempts, as the AI SDK's own. */
const IMAGE_RETRY_BASE_MS = 2000;

/**
 * Make an image request, trying again only on what waiting can end
 * (throttling, a provider's own failure, a dropped connection), as a chat's
 * request is retried. A spent balance, a refused key or a refused prompt
 * answers every attempt the same way, so it fails on the first.
 */
async function withImageRetries<T>(
  attempt: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  for (let retryCount = 1; ; retryCount++) {
    try {
      return await attempt();
    } catch (error) {
      const { kind } = classifyProviderError(error);
      const { retryAfterMs, shouldRetry } = APICallError.isInstance(error)
        ? readRetryHeaders(error.responseHeaders)
        : {};
      if (
        retryCount > IMAGE_RETRIES ||
        signal.aborted ||
        (kind !== "rate-limit" && kind !== "transient") ||
        shouldRetry === false ||
        (retryAfterMs ?? 0) > MAX_RETRY_AFTER_MS
      ) {
        throw error;
      }
      await sleep(
        retryDelayMs({
          baseMs: IMAGE_RETRY_BASE_MS,
          retryAfterMs,
          retryCount,
        }),
        undefined,
        { signal },
      );
    }
  }
}

type ImageStreamArgs = {
  count: number;
  parameters?: ImageGenerationParameters;
  prompt: string;
  /** The image model Settings names (`selectImageModel`). */
  selected: SelectedImageModel;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  sourceImages?: Buffer[];
  /** The chat asking, which its record of model requests files the image under. */
  chatId: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceServerURL: WorkspaceServerURL;
};

/**
 * Progressive generation used by the generate_image tool, recorded as one
 * image request whichever path made it: the streamed one is a plain fetch and
 * `generateImage` emits no telemetry, so neither would be recorded otherwise.
 */
export async function* generateImageStream(args: ImageStreamArgs) {
  const startedAt = Date.now();
  let final: ImageStreamChunk | undefined;
  let failure: string | undefined;
  try {
    for await (const chunk of streamImages(args)) {
      if (chunk.isOk()) {
        if (chunk.value.kind === "final") {
          final = chunk.value;
        }
      } else {
        failure = chunk.error.message;
      }
      yield chunk;
    }
  } finally {
    recordActivity(
      {
        connection: final?.config,
        kind: "image",
        purpose: "image",
        chatId: args.chatId,
        sessionId: args.sessionId,
      },
      {
        durationMs: Date.now() - startedAt,
        error: failure ?? null,
        inputTokens: final?.usage?.inputTokens ?? null,
        imageQuality: final?.quality ?? null,
        modelRequested: final?.modelId ?? null,
        modelServed: final?.modelIdServed ?? null,
        outputTokens: final?.usage?.outputTokens ?? null,
        startedAt,
        status: final ? "finished" : args.signal.aborted ? "stopped" : "failed",
      },
    );
  }
}

/** The image from the model Settings names, and only from it. */
async function* streamImages(args: ImageStreamArgs) {
  const resolved = await getImageModelFor({
    config: args.selected.config,
    model: args.selected.model,
    workspaceServerURL: args.workspaceServerURL,
  });
  yield* imagesFrom(args, resolved);
}

// Streams partial frames for Instrument's streamed models (text-to-image
// only), or yields a single buffered chunk for every other path.
async function* imagesFrom(
  args: ImageStreamArgs,
  resolved: ResolvedImageModel,
) {
  // Stream only Instrument's streamed models for text-to-image. A
  // test-injected model has no HTTP endpoint to stream from, so it takes the
  // buffered path too.
  const canStream =
    resolved.config.type === OUR_MODELS.providerType &&
    STREAMED_IMAGE_MODEL_IDS.has(resolved.entry.id) &&
    !(args.sourceImages && args.sourceImages.length > 0) &&
    !(TEST_IMAGE_MODEL_OVERRIDE_KEY in resolved.config);

  if (canStream) {
    yield* streamViaOpenRouter({
      ...args,
      config: resolved.config,
      model: resolved.entry,
    });
    return;
  }

  const result = await generateBufferedImage({
    count: args.count,
    parameters: args.parameters,
    prompt: args.prompt,
    resolved,
    sessionId: args.sessionId,
    signal: args.signal,
    sourceImages: args.sourceImages,
    workspaceConfig: args.workspaceConfig,
  });
  if (result.isErr()) {
    yield err(result.error);
    return;
  }
  const value = result.value;
  yield ok<ImageStreamChunk>({
    appliedParameters: value.appliedParameters,
    config: value.config,
    images: value.images.map((file) => ({
      base64: file.base64,
      mediaType: file.mediaType,
    })),
    kind: "final",
    modelId: value.modelId,
    modelIdServed: value.modelIdServed,
    ...("quality" in value && value.quality && { quality: value.quality }),
    usage: {
      inputTokens: value.usage.inputTokens,
      outputTokens: value.usage.outputTokens,
      totalTokens: value.usage.totalTokens,
    },
  });
}

async function* streamViaOpenRouter(args: {
  config: ImageProviderConfig;
  count: number;
  model: AIGatewayImageModel.Type;
  parameters?: ImageGenerationParameters;
  prompt: string;
  sessionId: StoreId.Session;
  signal: AbortSignal;
  workspaceConfig: WorkspaceConfig;
  workspaceServerURL: WorkspaceServerURL;
}) {
  const modelId = args.model.id;
  // The streaming body sends provider-option knobs (quality/background) as
  // top-level fields, which is what OpenRouter's images API expects.
  const { aspectRatio, providerParams } = resolveImageParameters({
    model: args.model,
    parameters: args.parameters,
    providerType: args.config.type,
  });
  const appliedParameters = appliedParametersFrom({
    aspectRatio,
    providerParams,
  });
  const fail = (message: string, responseBody?: string) => {
    const error = new TypedError.APICall(message, { responseBody });
    if (!args.signal.aborted) {
      args.workspaceConfig.captureException(error);
    }
    return err(error);
  };

  try {
    for await (const event of streamOpenRouterImage({
      config: args.config,
      count: args.count,
      modelId,
      parameters: providerParams,
      prompt: args.prompt,
      sessionId: args.sessionId,
      signal: args.signal,
      workspaceServerURL: args.workspaceServerURL,
    })) {
      if (event.type === "refused") {
        yield err(new ImageRefused(event.refusal));
        return;
      }
      if (event.type === "error") {
        yield fail(event.message, event.responseBody);
        return;
      }
      yield ok<ImageStreamChunk>({
        appliedParameters,
        config: args.config,
        images: [
          {
            base64: event.base64,
            mediaType:
              event.type === "completed" ? event.mediaType : "image/png",
          },
        ],
        kind: event.type === "completed" ? "final" : "partial",
        modelId,
        modelIdServed:
          event.type === "completed"
            ? servedModelId(modelId, event.modelId)
            : undefined,
        quality:
          event.type === "completed"
            ? generatedQuality(event.quality, appliedParameters)
            : undefined,
        usage: event.type === "completed" ? event.usage : undefined,
      });
    }
  } catch (error) {
    yield fail(error instanceof Error ? error.message : "Image stream failed");
  }
}
