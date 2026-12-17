import { OUR_MODELS } from "@instrument-org/shared";

import { type ImageGenerationProviderType } from "./providers/metadata";

// Hand-maintained catalog of the generation parameters each image provider's
// selected model actually accepts. Values are transported to the model as a
// standard AI SDK image param (aspectRatio, or a size worked out from it) or
// as a top-level provider option (quality/background), depending on `via`. Keyed by provider
// type because each type resolves to a fixed model; the same underlying model
// reached through different providers can expose different knobs (e.g. the
// OpenRouter images endpoint advertises more aspect ratios than the Google SDK).
// Sourced from the providers' live capability descriptors, not synced at build
// time -- update by hand when a provider's default image model changes.

export interface ImageModelCapabilities {
  readonly params: Readonly<Partial<Record<ImageKnob, ImageParamSpec>>>;
  // Appended to the tool description for models that steer shape through the
  // prompt rather than a parameter.
  readonly shapeGuidance?: string;
  readonly supportsStreaming: boolean;
}

type ImageKnob = "aspectRatio" | "background" | "quality";

interface ImageParamSpec {
  readonly values: readonly string[];
  // `size`: an aspect ratio sent as the WIDTHxHEIGHT the model takes instead.
  readonly via: "providerOption" | "size" | "standard";
}

const QUALITY_LEVELS = ["auto", "low", "medium", "high"] as const;
const GPT_IMAGE_BACKGROUND = ["auto", "opaque"] as const;

// GPT Image 2.6 Flare, as OpenAI's image guide and OpenRouter's image model
// list give it.
const FLARE_QUALITY = [...QUALITY_LEVELS, "xhigh", "max"] as const;
const FLARE_BACKGROUND = ["auto", "opaque", "transparent"] as const;

// Grok Imagine 2.0's quality and aspect ratios, as xAI's docs and
// OpenRouter's listing give them. The AI SDK also allows a quality of
// "high", which neither does.
const GROK_IMAGE_QUALITY = ["low", "medium", "auto"] as const;
const GROK_IMAGE_ASPECT_RATIOS = [
  "1:1",
  "16:9",
  "9:16",
  "4:3",
  "3:4",
  "3:2",
  "2:3",
  "2:1",
  "1:2",
  "19.5:9",
  "9:19.5",
  "20:9",
  "9:20",
  "21:9",
  "5:2",
] as const;

// Aspect ratios for Flare on OpenRouter's Images API.
const FLARE_OPENROUTER_ASPECT_RATIOS = [
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
  "1:2",
  "2:1",
  "1:3",
  "3:1",
] as const;

// The aspect ratios @ai-sdk/google's image config takes.
const GEMINI_GOOGLE_ASPECT_RATIOS = [
  "1:1",
  "2:3",
  "3:2",
  "3:4",
  "4:3",
  "4:5",
  "5:4",
  "9:16",
  "16:9",
  "21:9",
  "1:8",
  "8:1",
  "1:4",
  "4:1",
] as const;

// GPT Image takes a size rather than an aspect ratio: these ratios are sent as
// the size `sizeForAspectRatio` works out.
const OPENAI_ASPECT_RATIOS = FLARE_OPENROUTER_ASPECT_RATIOS;

const PROMPT_SHAPE_GUIDANCE =
  "This model has no aspect ratio; describe the desired dimensions, orientation, or framing in the prompt.";

const NO_PARAMS: ImageModelCapabilities = {
  params: {},
  supportsStreaming: false,
};

/** Grok Imagine, reached with a key or a Grok account alike. */
const XAI_IMAGE: ImageModelCapabilities = {
  params: {
    aspectRatio: { values: GROK_IMAGE_ASPECT_RATIOS, via: "standard" },
    quality: { values: GROK_IMAGE_QUALITY, via: "providerOption" },
  },
  supportsStreaming: false,
};

const IMAGE_CAPABILITIES: Record<
  ImageGenerationProviderType,
  ImageModelCapabilities
> = {
  deepinfra: NO_PARAMS,
  fireworks: NO_PARAMS,
  "grok-account": XAI_IMAGE,
  google: {
    params: {
      aspectRatio: { values: GEMINI_GOOGLE_ASPECT_RATIOS, via: "standard" },
    },
    supportsStreaming: false,
  },
  openai: {
    params: {
      aspectRatio: { values: OPENAI_ASPECT_RATIOS, via: "size" },
      background: { values: FLARE_BACKGROUND, via: "providerOption" },
      quality: { values: FLARE_QUALITY, via: "providerOption" },
    },
    supportsStreaming: false,
  },
  openrouter: {
    params: {
      aspectRatio: { values: FLARE_OPENROUTER_ASPECT_RATIOS, via: "standard" },
      background: { values: FLARE_BACKGROUND, via: "providerOption" },
      quality: { values: FLARE_QUALITY, via: "providerOption" },
    },
    supportsStreaming: false,
  },
  [OUR_MODELS.providerType]: {
    params: {
      background: { values: GPT_IMAGE_BACKGROUND, via: "providerOption" },
      quality: { values: QUALITY_LEVELS, via: "providerOption" },
    },
    shapeGuidance: PROMPT_SHAPE_GUIDANCE,
    supportsStreaming: true,
  },
  vercel: NO_PARAMS,
  "x-ai": XAI_IMAGE,
};

// AI SDK `providerOptions` key for each provider's image model. Provider-option
// knobs (quality/background) are nested under this key; standard knobs are not.
const PROVIDER_IMAGE_OPTION_NAMESPACE: Record<
  ImageGenerationProviderType,
  string
> = {
  deepinfra: "deepinfra",
  fireworks: "fireworks",
  google: "google",
  "grok-account": "xai",
  openai: "openai",
  openrouter: "openrouter",
  [OUR_MODELS.providerType]: "openrouter",
  vercel: "vercel",
  "x-ai": "xai",
};

export function describeImageParameters(
  capabilities: ImageModelCapabilities,
): string {
  const lines = Object.entries(capabilities.params).map(
    ([knob, spec]) => `- ${knob}: one of ${spec.values.join(", ")}`,
  );
  const parts =
    lines.length > 0
      ? [
          "The selected image model takes:",
          ...lines,
          "Other values are ignored.",
        ]
      : ["The selected image model takes no settings."];
  if (capabilities.shapeGuidance) {
    parts.push(capabilities.shapeGuidance);
  }
  return parts.join("\n");
}

export function imageCapabilitiesForProvider(
  providerType: ImageGenerationProviderType,
): ImageModelCapabilities {
  return IMAGE_CAPABILITIES[providerType];
}

export function imageModelSupportsStreaming(
  providerType: ImageGenerationProviderType,
): boolean {
  return IMAGE_CAPABILITIES[providerType].supportsStreaming;
}

// Validates agent-supplied parameters against the selected model's catalog and
// splits them into the standard AI SDK image param (aspectRatio) and the
// top-level provider-option bag (quality/background). Unsupported names or
// out-of-range values are dropped. A model that takes `medium` is asked for it
// when the agent names no quality, since one left unset is the model's own
// `auto`, which can cost as much as `high`.
const DEFAULT_QUALITY = "medium";

export function resolveImageParameters({
  parameters,
  providerType,
}: {
  parameters?: Record<string, boolean | number | string>;
  providerType: ImageGenerationProviderType;
}): {
  aspectRatio?: `${number}:${number}`;
  namespace: string;
  providerParams: Record<string, boolean | number | string>;
  size?: `${number}x${number}`;
} {
  const capabilities = IMAGE_CAPABILITIES[providerType];
  const providerParams: Record<string, boolean | number | string> = {};
  let aspectRatio: `${number}:${number}` | undefined;
  let size: `${number}x${number}` | undefined;

  // Iterate the model's known knobs, not the agent-supplied keys, so a hostile
  // key (e.g. `constructor`) can't resolve to an inherited value on
  // capabilities.params.
  for (const knob of Object.keys(capabilities.params) as ImageKnob[]) {
    const spec = capabilities.params[knob];
    const value =
      parameters?.[knob] ??
      (knob === "quality" && spec?.values.includes(DEFAULT_QUALITY)
        ? DEFAULT_QUALITY
        : undefined);
    if (spec === undefined || value === undefined) {
      continue;
    }
    if (!spec.values.includes(String(value))) {
      continue;
    }
    if (spec.via === "standard" && knob === "aspectRatio") {
      if (typeof value === "string") {
        // Validated above against the model's allowed `${number}:${number}` set.
        aspectRatio = value as `${number}:${number}`;
      }
    } else if (spec.via === "size" && typeof value === "string") {
      size = sizeForAspectRatio(value);
    } else if (spec.via === "providerOption") {
      providerParams[knob] = value;
    }
  }

  return {
    aspectRatio,
    namespace: PROVIDER_IMAGE_OPTION_NAMESPACE[providerType],
    providerParams,
    size,
  };
}

/**
 * The size GPT Image is asked for in place of an aspect ratio: 1024 square,
 * otherwise 1536 on the long edge, as its standard 1536x1024, with the short
 * edge rounded to the multiple of 16 it requires. Every ratio offered is
 * between 1:3 and 3:1, which keeps the smallest, 1536x512, above its minimum
 * pixel count.
 */
export function sizeForAspectRatio(ratio: string): `${number}x${number}` {
  const [width = 1, height = 1] = ratio.split(":").map(Number);
  if (width === height) {
    return "1024x1024";
  }
  const short =
    Math.round(
      (1536 * Math.min(width, height)) / Math.max(width, height) / 16,
    ) * 16;
  return width > height ? `1536x${short}` : `${short}x1536`;
}
