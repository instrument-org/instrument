import { Result } from "typescript-result";
import { z } from "zod";

import { type AIGatewayProviderConfig } from "../../schemas/provider-config";
import { type AIGatewayVideoModel } from "../../schemas/video-model";
import { TypedError } from "../errors";
import { fetchJson } from "../fetch-json";
import { type KnownMediaModel } from "../media-models";
import { openAICompatibleURL } from "../providers/openai-compatible-url";
import { setProviderAuthHeaders } from "../providers/set-auth-headers";

type KnownVideoModel = KnownMediaModel<AIGatewayVideoModel.Type>;

// Read loosely: a list this client cannot read counts as empty, and an entry
// it cannot read is dropped, rather than the catalog failing whole.
const strings = z.array(z.string()).nullish().catch(undefined);
const numbers = z.array(z.number()).nullish().catch(undefined);

const ResponseSchema = z.object({ data: z.array(z.unknown()) });

const OpenRouterVideoModelSchema = z.object({
  generate_audio: z.boolean().nullish().catch(undefined),
  id: z.string(),
  name: z.string(),
  required_input_modalities: strings,
  supported_aspect_ratios: strings,
  supported_durations: numbers,
  supported_frame_images: strings,
  supported_resolutions: strings,
  supported_tasks: strings,
  upscale_factor: z.unknown().optional(),
});

const VercelVideoModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.literal("video"),
  video_capabilities: z.object({
    generate_audio: z.boolean().nullish().catch(undefined),
    supported_aspect_ratios: strings,
    supported_durations_seconds: numbers,
    supported_operations: z.array(z.string()),
    supported_resolutions: strings,
  }),
});

/**
 * The models each gateway's picker lists first, in this order, and the first
 * of them the one the app picks: a short list that covers the best clips, the
 * longest and the most realistic. The names are the catalog's, for naming
 * them before there is a key to read it with.
 */
export const RECOMMENDED_VIDEO_MODELS = {
  openrouter: [
    { id: "x-ai/grok-imagine-video-1.5", name: "Grok Imagine Video 1.5" },
    { id: "meta/muse-video-2", name: "Muse Video 2" },
    { id: "bytedance/seedance-2.6", name: "Seedance 2.6" },
    { id: "google/veo-3.1", name: "Veo 3.1" },
    { id: "runway/gen-4.5", name: "Gen-4.5" },
  ],
  vercel: [
    { id: "klingai/kling-4.0", name: "Kling 4.0" },
    { id: "meta/muse-video-2.0", name: "Muse Video 2.0" },
    { id: "bytedance/seedance-2.6", name: "Seedance 2.6" },
    { id: "google/veo-3.1-generate-001", name: "Veo 3.1" },
  ],
} as const;

/** The video models an OpenRouter key runs, from its videos catalog. */
export function fetchOpenRouterVideoModels(
  config: AIGatewayProviderConfig.Type,
) {
  return fetchCatalog(config, "/videos/models", parseOpenRouterVideoModels);
}

/** The video models a Vercel AI Gateway key runs, from its models list. */
export function fetchVercelVideoModels(config: AIGatewayProviderConfig.Type) {
  return fetchCatalog(config, "/models", parseVercelVideoModels);
}

function fetchCatalog(
  config: AIGatewayProviderConfig.Type,
  path: `/${string}`,
  parse: (data: unknown) => Result<KnownVideoModel[], TypedError.Parse>,
) {
  const headers = new Headers({ "Content-Type": "application/json" });
  setProviderAuthHeaders(headers, config);
  return Result.gen(function* () {
    const data = yield* fetchJson({
      headers,
      url: openAICompatibleURL({ config, path }),
    });
    return yield* parse(data);
  });
}

/**
 * The entries a prompt alone makes a clip from: not the ones that need a
 * picture, a video or a voice first, and not the upscalers.
 */
export function parseOpenRouterVideoModels(data: unknown) {
  return parseCatalog(data, "openrouter", (raw) => {
    const parsed = OpenRouterVideoModelSchema.safeParse(raw);
    if (!parsed.success) {
      return undefined;
    }
    const entry = parsed.data;
    const makesFromPrompt =
      (entry.required_input_modalities ?? []).every(
        (each) => each === "text",
      ) &&
      (entry.supported_tasks ?? ["generate"]).includes("generate") &&
      (entry.upscale_factor ?? null) === null;
    return makesFromPrompt
      ? {
          id: entry.id,
          // OpenRouter writes the maker into the name ("Google: Veo 3.1").
          name: entry.name.replace(/^[^:]+:\s+/, ""),
          params: paramsOf({
            aspectRatios: entry.supported_aspect_ratios,
            durations: entry.supported_durations,
            resolutions: entry.supported_resolutions,
            sound: entry.generate_audio,
            startImage: entry.supported_frame_images?.includes("first_frame"),
          }),
        }
      : undefined;
  });
}

/** The entries that make a clip from a prompt, whatever else they do. */
export function parseVercelVideoModels(data: unknown) {
  return parseCatalog(data, "vercel", (raw) => {
    const parsed = VercelVideoModelSchema.safeParse(raw);
    if (!parsed.success) {
      return undefined;
    }
    const { id, name, video_capabilities: capabilities } = parsed.data;
    return capabilities.supported_operations.includes("text-to-video")
      ? {
          id,
          name,
          params: paramsOf({
            aspectRatios: capabilities.supported_aspect_ratios,
            durations: capabilities.supported_durations_seconds,
            resolutions: capabilities.supported_resolutions,
            sound: capabilities.generate_audio,
            startImage:
              capabilities.supported_operations.includes("image-to-video"),
          }),
        }
      : undefined;
  });
}

function parseCatalog(
  data: unknown,
  type: keyof typeof RECOMMENDED_VIDEO_MODELS,
  read: (
    raw: unknown,
  ) => Pick<KnownVideoModel, "id" | "name" | "params"> | undefined,
) {
  return Result.try(
    () => ResponseSchema.parse(data),
    (error) =>
      new TypedError.Parse(`Failed to validate ${type}'s video models`, {
        cause: error,
      }),
  ).map(({ data: entries }) => {
    const recommended = RECOMMENDED_VIDEO_MODELS[type].map(
      ({ id }): string => id,
    );
    const models = entries.flatMap((raw): KnownVideoModel[] => {
      const model = read(raw);
      const [maker, canonicalId] = model?.id.split("/") ?? [];
      return model && maker && canonicalId
        ? [
            {
              ...model,
              canonicalId,
              maker,
              ...(recommended.includes(model.id) && { recommended: true }),
            },
          ]
        : [];
    });
    return [
      ...recommended.flatMap(
        (id) => models.find((model) => model.id === id) ?? [],
      ),
      ...models.filter((model) => !model.recommended),
    ];
  });
}

function paramsOf(read: {
  aspectRatios: null | string[] | undefined;
  durations: null | number[] | undefined;
  resolutions: null | string[] | undefined;
  sound: boolean | null | undefined;
  startImage: boolean | undefined;
}): AIGatewayVideoModel.Params {
  return {
    // `adaptive` leaves the shape to the model, as leaving it out does.
    aspectRatios: (read.aspectRatios ?? []).filter((ratio) =>
      /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(ratio),
    ),
    // -1 leaves the length to the model.
    durations: (read.durations ?? [])
      .filter((seconds) => seconds > 0)
      .toSorted((a, b) => a - b),
    resolutions: read.resolutions ?? [],
    sound: read.sound ?? false,
    startImage: read.startImage ?? false,
  };
}
