import {
  type AIProviderType,
  type WorkspaceServerURL,
} from "@instrument-org/shared";
import { z } from "zod";

import {
  type AIGatewayProviderConfig,
  TEST_VIDEO_MAKER_OVERRIDE_KEY,
} from "../schemas/provider-config";
import { createVercelSDK, createXAISDK } from "./ai-sdk-for-provider-config";
import { internalURL } from "./internal-url";
import { internalAPIKey } from "./key-for-provider";
import { type VideoGenerationProviderType } from "./providers/metadata";
import { shortEdgeOf, type VideoSettings } from "./video-models";

export type VideoProviderConfig = AIGatewayProviderConfig.Type & {
  type: VideoGenerationProviderType;
};

/** One clip to make. */
export interface VideoRequest {
  /** The model's id on its connection. */
  modelId: string;
  prompt: string;
  settings: VideoSettings;
  startImage?: {
    data: Uint8Array;
    mediaType: string;
    size: { height: number; width: number };
  };
}

/** What a provider names a clip it is making by: JSON it gave, kept as it is. */
export const VideoOperationSchema = z.json();
export type VideoOperation = z.output<typeof VideoOperationSchema>;

/** How a clip stands with its provider. */
export type VideoCheck =
  /** Finished. `read` fetches the file, which providers keep for a day or less. */
  | {
      read: (signal?: AbortSignal) => Promise<Uint8Array>;
      status: "completed";
    }
  /** The provider gave up on it, in its own words. */
  | { reason: string; status: "failed" }
  | { status: "pending" };

/**
 * One connection's way of making clips. Every provider makes one as a job:
 * `start` asks for it, which is what costs money, and `check` asks after it by
 * the operation `start` answered with, in this launch of the app or a later
 * one. Neither retries, and both throw `VideoRequestError`.
 */
export interface VideoMaker {
  check: (input: {
    modelId: string;
    operation: VideoOperation;
    signal?: AbortSignal;
  }) => Promise<VideoCheck>;
  start: (
    request: VideoRequest,
    signal?: AbortSignal,
  ) => Promise<VideoOperation>;
}

/** A request about a clip the provider refused, or that never reached it. */
export class VideoRequestError extends Error {
  readonly provider: AIProviderType;
  /** The provider's HTTP status, or undefined when no answer came. */
  readonly status: number | undefined;
  readonly type = "gateway-video-request-error";

  constructor(
    message: string,
    options: ErrorOptions & { provider: AIProviderType; status?: number },
  ) {
    super(message, options);
    this.provider = options.provider;
    this.status = options.status;
  }
}

/** How a connection makes clips, its requests going through the gateway. */
export function videoMakerFor(
  config: VideoProviderConfig,
  workspaceServerURL: WorkspaceServerURL,
): VideoMaker {
  const testOverride = (
    config as { [TEST_VIDEO_MAKER_OVERRIDE_KEY]?: VideoMaker }
  )[TEST_VIDEO_MAKER_OVERRIDE_KEY];
  if (testOverride) {
    return testOverride;
  }
  const maker = makerOf(config, workspaceServerURL);
  const throwing = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw asRequestError(error, config.type);
    }
  };
  return {
    check: (input) =>
      throwing(async () => {
        const checked = await maker.check(input);
        return checked.status === "completed"
          ? {
              ...checked,
              read: (signal) => throwing(() => checked.read(signal)),
            }
          : checked;
      }),
    start: (request, signal) => throwing(() => maker.start(request, signal)),
  };
}

function makerOf(
  config: VideoProviderConfig,
  workspaceServerURL: WorkspaceServerURL,
): VideoMaker {
  switch (config.type) {
    case "google": {
      return googleMaker(config, workspaceServerURL);
    }
    case "grok-account":
    case "x-ai": {
      return sdkMaker(
        async (modelId) =>
          (await createXAISDK(config, workspaceServerURL)).video(modelId),
        ({ settings: { resolution } }) => ({
          ...(resolution && { providerOptions: { xai: { resolution } } }),
        }),
      );
    }
    case "openrouter": {
      return openRouterMaker(config, workspaceServerURL);
    }
    case "vercel": {
      return sdkMaker(
        (modelId) =>
          Promise.resolve(
            createVercelSDK(config, workspaceServerURL).videoModel(modelId),
          ),
        ({ settings, startImage }) => ({
          resolution: pixelsOf(settings, startImage?.size),
        }),
      );
    }
    default: {
      const exhaustive: never = config.type;
      throw new Error(`Unhandled provider type: ${JSON.stringify(exhaustive)}`);
    }
  }
}

type SDKVideoModel = ReturnType<
  ReturnType<typeof createVercelSDK>["videoModel"]
>;
type SDKStartOptions = Parameters<NonNullable<SDKVideoModel["doStart"]>>[0];

/** A provider whose AI SDK package starts a job and asks after it apart. */
function sdkMaker(
  modelFor: (modelId: string) => Promise<SDKVideoModel>,
  resolutionOptions: (
    request: Pick<VideoRequest, "settings" | "startImage">,
  ) => Partial<Pick<SDKStartOptions, "providerOptions" | "resolution">>,
): VideoMaker {
  return {
    check: async ({ modelId, operation, signal }) => {
      const model = await modelFor(modelId);
      if (!model.doStatus) {
        throw new Error(`${model.provider} can't be asked after a clip`);
      }
      const checked = await model.doStatus({ abortSignal: signal, operation });
      if (checked.status === "pending") {
        return { status: "pending" };
      }
      if (checked.status === "error") {
        return { reason: checked.error, status: "failed" };
      }
      const [video] = checked.videos;
      switch (video?.type) {
        case "base64": {
          return {
            read: () => Promise.resolve(Buffer.from(video.data, "base64")),
            status: "completed",
          };
        }
        case "binary": {
          return {
            read: () => Promise.resolve(video.data),
            status: "completed",
          };
        }
        case "url": {
          return {
            read: (readSignal) => download(video.url, { signal: readSignal }),
            status: "completed",
          };
        }
        default: {
          return { reason: "It answered with no video.", status: "failed" };
        }
      }
    },
    start: async ({ modelId, prompt, settings, startImage }, signal) => {
      const model = await modelFor(modelId);
      if (!model.doStart) {
        throw new Error(`${model.provider} can't start a clip`);
      }
      const { operation } = await model.doStart({
        abortSignal: signal,
        // Validated against the ratios the model lists.
        aspectRatio: settings.aspectRatio as SDKStartOptions["aspectRatio"],
        duration: settings.duration,
        fps: undefined,
        frameImages: undefined,
        generateAudio: undefined,
        image: startImage && {
          data: startImage.data,
          mediaType: startImage.mediaType,
          type: "file",
        },
        inputReferences: undefined,
        n: 1,
        prompt,
        providerOptions: {},
        resolution: undefined,
        seed: undefined,
        ...resolutionOptions({ settings, startImage }),
      });
      return VideoOperationSchema.parse(operation);
    },
  };
}

/**
 * A resolution as the width and height it comes to in the clip's shape: the
 * one asked for, or that of the picture it starts from.
 */
function pixelsOf(
  { aspectRatio, resolution }: VideoSettings,
  picture: { height: number; width: number } = { height: 9, width: 16 },
): `${number}x${number}` | undefined {
  const edge = resolution === undefined ? undefined : shortEdgeOf(resolution);
  if (edge === undefined) {
    return undefined;
  }
  const [width = 16, height = 9] = aspectRatio?.split(":").map(Number) ?? [
    picture.width,
    picture.height,
  ];
  // Video is encoded in pairs of pixels.
  const long =
    Math.round((edge * Math.max(width, height)) / Math.min(width, height) / 2) *
    2;
  return width >= height ? `${long}x${edge}` : `${edge}x${long}`;
}

/** Asks a provider directly, through the gateway, which adds its key. */
function requester(
  config: VideoProviderConfig,
  workspaceServerURL: WorkspaceServerURL,
) {
  const base = internalURL({ config, workspaceServerURL });
  const headers = { Authorization: `Bearer ${internalAPIKey()}` };
  return {
    download: (path: `/${string}`, signal?: AbortSignal) =>
      download(`${base}${path}`, { headers, signal }),
    json: async (
      path: `/${string}`,
      { body, signal }: { body?: object; signal?: AbortSignal } = {},
    ): Promise<unknown> => {
      const response = await fetch(`${base}${path}`, {
        body: body && JSON.stringify(body),
        headers: { ...headers, "Content-Type": "application/json" },
        method: body ? "POST" : "GET",
        signal,
      });
      if (!response.ok) {
        throw await refusalOf(response, config.type);
      }
      return response.json();
    },
  };
}

const OpenRouterJobSchema = z.object({
  error: z
    .union([z.string(), z.object({ message: z.string() })])
    .nullish()
    .catch(undefined),
  id: z.string(),
  status: z.string(),
});

const OPENROUTER_ENDED = new Set(["cancelled", "dead", "expired", "failed"]);

/** OpenRouter's videos API, whose AI SDK package only waits a clip out whole. */
function openRouterMaker(
  config: VideoProviderConfig,
  workspaceServerURL: WorkspaceServerURL,
): VideoMaker {
  const request = requester(config, workspaceServerURL);
  const JobIdSchema = z.object({ id: z.string() });
  return {
    check: async ({ operation, signal }) => {
      const id = encodeURIComponent(JobIdSchema.parse(operation).id);
      const job = OpenRouterJobSchema.parse(
        await request.json(`/videos/${id}`, { signal }),
      );
      if (job.status === "completed") {
        return {
          read: (readSignal) =>
            request.download(`/videos/${id}/content?index=0`, readSignal),
          status: "completed",
        };
      }
      if (OPENROUTER_ENDED.has(job.status)) {
        const said =
          typeof job.error === "string" ? job.error : job.error?.message;
        return {
          reason: said ?? `The job ended as ${job.status}.`,
          status: "failed",
        };
      }
      return { status: "pending" };
    },
    start: async ({ modelId, prompt, settings, startImage }, signal) => {
      const job = OpenRouterJobSchema.parse(
        await request.json("/videos", {
          body: {
            aspect_ratio: settings.aspectRatio,
            duration: settings.duration,
            frame_images: startImage && [
              {
                frame_type: "first_frame",
                image_url: { url: dataURL(startImage) },
                type: "image_url",
              },
            ],
            model: modelId,
            prompt,
            resolution: settings.resolution,
            // The same `user` every request for this connection sends.
            user: config.cacheIdentifier,
          },
          signal,
        }),
      );
      return { id: job.id };
    },
  };
}

const InteractionSchema = z.object({
  errors: z
    .array(z.object({ message: z.string().optional() }))
    .nullish()
    .catch(undefined),
  id: z.string(),
  status: z.string(),
  steps: z
    .array(
      z.object({
        content: z
          .array(
            z.object({
              data: z.string().optional(),
              text: z.string().optional(),
              type: z.string(),
            }),
          )
          .nullish()
          .catch(undefined),
        type: z.string(),
      }),
    )
    .nullish()
    .catch(undefined),
});

/** Google's Interactions API, the one that runs Gemini Omni, in the background. */
function googleMaker(
  config: VideoProviderConfig,
  workspaceServerURL: WorkspaceServerURL,
): VideoMaker {
  const request = requester(config, workspaceServerURL);
  const InteractionIdSchema = z.object({ interactionId: z.string() });
  return {
    check: async ({ operation, signal }) => {
      const id = InteractionIdSchema.parse(operation).interactionId;
      const interaction = InteractionSchema.parse(
        await request.json(`/interactions/${encodeURIComponent(id)}`, {
          signal,
        }),
      );
      if (["in_progress", "queued"].includes(interaction.status)) {
        return { status: "pending" };
      }
      const made = (interaction.steps ?? [])
        .filter((step) => step.type === "model_output")
        .flatMap((step) => step.content ?? []);
      const data = made.find((part) => part.type === "video")?.data;
      if (interaction.status === "completed" && data) {
        return {
          read: () => Promise.resolve(Buffer.from(data, "base64")),
          status: "completed",
        };
      }
      const said =
        interaction.errors?.find((error) => error.message)?.message ??
        made.find((part) => part.text)?.text;
      return {
        reason: said ?? `It ended as ${interaction.status} with no video.`,
        status: "failed",
      };
    },
    start: async ({ modelId, prompt, settings, startImage }, signal) => {
      const interaction = InteractionSchema.parse(
        await request.json("/interactions", {
          body: {
            background: true,
            input: startImage
              ? [
                  {
                    data: Buffer.from(startImage.data).toString("base64"),
                    mime_type: startImage.mediaType,
                    type: "image",
                  },
                  { text: prompt, type: "text" },
                ]
              : prompt,
            model: modelId,
            response_format: {
              aspect_ratio: settings.aspectRatio,
              duration: `${settings.duration}s`,
              resolution: settings.resolution,
              type: "video",
            },
          },
          signal,
        }),
      );
      return { interactionId: interaction.id };
    },
  };
}

async function download(
  url: string,
  {
    headers,
    signal,
  }: { headers?: Record<string, string>; signal?: AbortSignal },
): Promise<Uint8Array> {
  const response = await fetch(url, { headers, signal });
  if (!response.ok) {
    // `asRequestError` gives it the provider.
    throw Object.assign(
      new Error(`The clip's file answered ${response.status}`),
      { statusCode: response.status },
    );
  }
  return new Uint8Array(await response.arrayBuffer());
}

function dataURL({ data, mediaType }: { data: Uint8Array; mediaType: string }) {
  return `data:${mediaType};base64,${Buffer.from(data).toString("base64")}`;
}

const RefusalSchema = z.object({
  error: z.union([z.string(), z.object({ message: z.string() })]),
});

/** A refusal in the provider's own words where its body has them. */
async function refusalOf(response: Response, provider: AIProviderType) {
  const text = await response.text();
  let message = `It answered ${response.status}.`;
  try {
    const { error } = RefusalSchema.parse(JSON.parse(text));
    message = typeof error === "string" ? error : error.message;
  } catch {
    // The status alone says it.
  }
  return new VideoRequestError(message, { provider, status: response.status });
}

const StatusSchema = z.object({ statusCode: z.number() });

/** What went wrong with a request, whichever client raised it. */
function asRequestError(error: unknown, provider: AIProviderType) {
  if (error instanceof VideoRequestError) {
    return error;
  }
  const status = StatusSchema.safeParse(error);
  return new VideoRequestError(
    error instanceof Error ? error.message : String(error),
    {
      cause: error,
      provider,
      ...(status.success && { status: status.data.statusCode }),
    },
  );
}
