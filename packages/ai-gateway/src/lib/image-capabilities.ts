import { OUR_IMAGE_MODELS, OUR_MODELS } from "@instrument-org/shared";

import { type AIGatewayImageModel } from "../schemas/image-model";
import { type ImageGenerationProviderType } from "./providers/metadata";

// Hand-maintained catalog of the image models each kind of connection runs,
// with the generation settings each model actually takes. Values reach the
// model as a standard AI SDK image param (aspectRatio, or a size worked out
// from it) or as a top-level provider option (quality/background), as `via`
// says. The same model reached through different providers can take
// different values (OpenRouter's images endpoint offers more aspect ratios
// than the Google SDK), so each kind lists its own. OpenRouter's list comes
// from its images catalog (`listImageModels`); its entry here stands in while
// that catalog can't be read. Sourced from the providers' own docs and
// listings: update by hand when one serves a new image model, and name it as
// `replacedBy` on each earlier version of its series that it replaces.

/** One model as a kind of connection lists it, before it is tied to one connection. */
export type KnownImageModel = Omit<
  AIGatewayImageModel.Type,
  "replacedBy" | "uri"
> & {
  /** The id the model's URI names it by, after its maker. */
  canonicalId: string;
  /** The `canonicalId` of the model of this kind that replaced it. */
  replacedBy?: string;
};

type ImageKnob = keyof AIGatewayImageModel.Params;

const QUALITY_LEVELS = ["auto", "low", "medium", "high"] as const;
const GPT_IMAGE_BACKGROUND = ["auto", "opaque"] as const;

// GPT Image 2.6, as OpenAI's image guide and OpenRouter's image model list
// give it.
const GPT_IMAGE_2_6_QUALITY = [...QUALITY_LEVELS, "xhigh", "max"] as const;
const GPT_IMAGE_2_6_BACKGROUND = ["auto", "opaque", "transparent"] as const;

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

// Aspect ratios for GPT Image 2.6 on OpenRouter's Images API.
const GPT_IMAGE_OPENROUTER_ASPECT_RATIOS = [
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

// The aspect ratios @ai-sdk/google's image config takes, which OpenRouter's
// listing gives Nano Banana too.
const GEMINI_ASPECT_RATIOS = [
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
const OPENAI_ASPECT_RATIOS = GPT_IMAGE_OPENROUTER_ASPECT_RATIOS;

const PROMPT_SHAPE_GUIDANCE =
  "This model has no aspect ratio; describe the desired dimensions, orientation, or framing in the prompt.";

const GPT_IMAGE_2_6_DIRECT: AIGatewayImageModel.Params = {
  aspectRatio: { values: [...OPENAI_ASPECT_RATIOS], via: "size" },
  background: { values: [...GPT_IMAGE_2_6_BACKGROUND], via: "providerOption" },
  quality: { values: [...GPT_IMAGE_2_6_QUALITY], via: "providerOption" },
};

const GPT_IMAGE_2_6_OPENROUTER: AIGatewayImageModel.Params = {
  aspectRatio: {
    values: [...GPT_IMAGE_OPENROUTER_ASPECT_RATIOS],
    via: "standard",
  },
  background: { values: [...GPT_IMAGE_2_6_BACKGROUND], via: "providerOption" },
  quality: { values: [...GPT_IMAGE_2_6_QUALITY], via: "providerOption" },
};

const GEMINI_IMAGE: AIGatewayImageModel.Params = {
  aspectRatio: { values: [...GEMINI_ASPECT_RATIOS], via: "standard" },
};

/** Grok Imagine, reached with a key or a Grok account alike. */
const GROK_IMAGINE: KnownImageModel = {
  canonicalId: "grok-imagine-image-2.0",
  id: "grok-imagine-image-2.0",
  maker: "x-ai",
  name: "Grok Imagine 2.0",
  params: {
    aspectRatio: { values: [...GROK_IMAGE_ASPECT_RATIOS], via: "standard" },
    quality: { values: [...GROK_IMAGE_QUALITY], via: "providerOption" },
  },
};

const FLARE_THROUGH_GATEWAY: KnownImageModel = {
  canonicalId: "gpt-image-2.6-flare",
  id: "openai/gpt-image-2.6-flare",
  maker: "openai",
  name: "GPT Image 2.6 Flare",
  params: GPT_IMAGE_2_6_OPENROUTER,
};

/** The GPT Image settings Instrument's ChatGPT images path takes. */
const OUR_GPT_IMAGE: AIGatewayImageModel.Params = {
  background: { values: [...GPT_IMAGE_BACKGROUND], via: "providerOption" },
  quality: { values: [...QUALITY_LEVELS], via: "providerOption" },
};

/** An entry of Instrument's own, its id split at the slash as a URI names it. */
function ours(
  model: (typeof OUR_IMAGE_MODELS)[keyof typeof OUR_IMAGE_MODELS],
  params: AIGatewayImageModel.Params,
): KnownImageModel {
  return {
    canonicalId: model.id.slice(OUR_MODELS.prefix.length + 1),
    id: model.id,
    maker: model.maker,
    name: model.name,
    params,
  };
}

/**
 * Each kind of connection's image models, in the order the picker lists
 * them, and the one the app picks for that kind before the person has
 * chosen one (`defaultId`): the model each kind made images with before the
 * setting existed.
 */
const KNOWN_IMAGE_MODELS: Record<
  ImageGenerationProviderType,
  { defaultId: string; models: readonly KnownImageModel[] }
> = {
  deepinfra: {
    defaultId: "black-forest-labs/FLUX-1-schnell",
    models: [
      {
        canonicalId: "FLUX-1-schnell",
        id: "black-forest-labs/FLUX-1-schnell",
        maker: "black-forest-labs",
        name: "FLUX.1 [schnell]",
        params: {},
      },
    ],
  },
  fireworks: {
    defaultId: "accounts/fireworks/models/flux-1-schnell-fp8",
    models: [
      {
        canonicalId: "flux-1-schnell-fp8",
        id: "accounts/fireworks/models/flux-1-schnell-fp8",
        maker: "black-forest-labs",
        name: "FLUX.1 [schnell]",
        params: {},
      },
    ],
  },
  google: {
    defaultId: "gemini-3.1-flash-lite-image",
    models: [
      {
        canonicalId: "gemini-nano-banana-3",
        id: "gemini-nano-banana-3",
        maker: "google",
        name: "Nano Banana 3",
        params: GEMINI_IMAGE,
      },
      {
        canonicalId: "gemini-nano-banana-2.1",
        id: "gemini-nano-banana-2.1",
        maker: "google",
        name: "Nano Banana 2.1",
        params: GEMINI_IMAGE,
        replacedBy: "gemini-nano-banana-3",
      },
      {
        canonicalId: "gemini-3-pro-image",
        id: "gemini-3-pro-image",
        maker: "google",
        name: "Nano Banana Pro",
        params: GEMINI_IMAGE,
      },
      {
        canonicalId: "gemini-3.1-flash-image",
        id: "gemini-3.1-flash-image",
        maker: "google",
        name: "Nano Banana 2",
        params: GEMINI_IMAGE,
        replacedBy: "gemini-nano-banana-3",
      },
      {
        canonicalId: "gemini-3.1-flash-lite-image",
        id: "gemini-3.1-flash-lite-image",
        maker: "google",
        name: "Nano Banana 2 Lite",
        params: GEMINI_IMAGE,
      },
    ],
  },
  "grok-account": {
    defaultId: GROK_IMAGINE.id,
    models: [GROK_IMAGINE],
  },
  [OUR_MODELS.providerType]: {
    defaultId: OUR_IMAGE_MODELS.auto.id,
    models: [
      ours(OUR_IMAGE_MODELS.auto, OUR_GPT_IMAGE),
      ours(OUR_IMAGE_MODELS.chatgpt, OUR_GPT_IMAGE),
      ours(OUR_IMAGE_MODELS.nanoBanana, GEMINI_IMAGE),
    ],
  },
  openai: {
    defaultId: "gpt-image-2.6-flare",
    models: [
      {
        canonicalId: "gpt-image-2.6-flare",
        id: "gpt-image-2.6-flare",
        maker: "openai",
        name: "GPT Image 2.6 Flare",
        params: GPT_IMAGE_2_6_DIRECT,
      },
      {
        canonicalId: "gpt-image-2.6-sunburst",
        id: "gpt-image-2.6-sunburst",
        maker: "openai",
        name: "GPT Image 2.6 Sunburst",
        params: GPT_IMAGE_2_6_DIRECT,
      },
    ],
  },
  openrouter: {
    defaultId: FLARE_THROUGH_GATEWAY.id,
    models: [FLARE_THROUGH_GATEWAY],
  },
  vercel: {
    defaultId: FLARE_THROUGH_GATEWAY.id,
    models: [FLARE_THROUGH_GATEWAY],
  },
  "x-ai": {
    defaultId: GROK_IMAGINE.id,
    models: [GROK_IMAGINE],
  },
};

/** The image models a kind of connection is known to run, in the picker's order. */
export function knownImageModels(
  providerType: ImageGenerationProviderType,
): readonly KnownImageModel[] {
  return KNOWN_IMAGE_MODELS[providerType].models;
}

/** The model the app picks for a kind of connection when nobody has chosen one. */
export function defaultImageModel(
  providerType: ImageGenerationProviderType,
): KnownImageModel {
  const { defaultId, models } = KNOWN_IMAGE_MODELS[providerType];
  const found = models.find((model) => model.id === defaultId);
  if (!found) {
    throw new Error(`No default image model for ${providerType}`);
  }
  return found;
}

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

/**
 * The settings an image model takes, for the agent's system information. A
 * model with no aspect ratio is shaped through the prompt, which says so.
 */
export function describeImageParameters(
  model: Pick<AIGatewayImageModel.Type, "params">,
): string {
  const lines = Object.entries(model.params).map(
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
  if (model.params.aspectRatio === undefined) {
    parts.push(PROMPT_SHAPE_GUIDANCE);
  }
  return parts.join("\n");
}

// Validates agent-supplied parameters against the selected model's catalog
// entry and splits them into the standard AI SDK image param (aspectRatio)
// and the top-level provider-option bag (quality/background). Unsupported
// names or out-of-range values are dropped. A model that takes `medium` is
// asked for it when the agent names no quality, since one left unset is the
// model's own `auto`, which can cost as much as `high`.
const DEFAULT_QUALITY = "medium";

export function resolveImageParameters({
  model,
  parameters,
  providerType,
}: {
  model: Pick<AIGatewayImageModel.Type, "params">;
  parameters?: Record<string, boolean | number | string>;
  providerType: ImageGenerationProviderType;
}): {
  aspectRatio?: `${number}:${number}`;
  namespace: string;
  providerParams: Record<string, boolean | number | string>;
  size?: `${number}x${number}`;
} {
  const providerParams: Record<string, boolean | number | string> = {};
  let aspectRatio: `${number}:${number}` | undefined;
  let size: `${number}x${number}` | undefined;

  // Iterate the model's known knobs, not the agent-supplied keys, so a hostile
  // key (e.g. `constructor`) can't resolve to an inherited value on
  // model.params.
  for (const knob of Object.keys(model.params) as ImageKnob[]) {
    const spec = model.params[knob];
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
