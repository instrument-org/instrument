import { range } from "radashi";

import { type AIGatewayVideoModel } from "../schemas/video-model";
import {
  fetchOpenRouterVideoModels,
  fetchVercelVideoModels,
} from "./fetch-models/video-catalogs";
import {
  defaultMediaModel,
  type KnownMediaModel,
  type KnownMediaModels,
  type MediaKind,
  mediaModels,
} from "./media-models";
import {
  makesVideo,
  type VideoGenerationProviderType,
} from "./providers/metadata";

type KnownVideoModel = KnownMediaModel<AIGatewayVideoModel.Type>;

const seconds = (from: number, to: number) => [...range(from, to)];

// Hand-maintained for the connections that serve their own few models, from
// xAI's and Google's docs. OpenRouter's and Vercel's lists come from their
// catalogs (`video-catalogs.ts`); the entries here stand in while those can't
// be read.
const GROK_PARAMS: AIGatewayVideoModel.Params = {
  aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"],
  durations: seconds(1, 15),
  resolutions: ["480p", "720p", "1080p"],
  sound: true,
  startImage: true,
};

const GROK_VIDEO: KnownVideoModel = {
  canonicalId: "grok-imagine-video-1.5",
  id: "grok-imagine-video-1.5",
  maker: "x-ai",
  name: "Grok Imagine Video 1.5",
  params: GROK_PARAMS,
};

const GROK: { defaultId: string; models: KnownVideoModel[] } = {
  defaultId: GROK_VIDEO.id,
  models: [
    GROK_VIDEO,
    {
      canonicalId: "grok-imagine-video-1.5-lite",
      id: "grok-imagine-video-1.5-lite",
      maker: "x-ai",
      name: "Grok Imagine Video 1.5 Lite",
      params: GROK_PARAMS,
    },
  ],
};

const OMNI: KnownVideoModel = {
  canonicalId: "gemini-omni-1.2-flash",
  id: "gemini-omni-1.2-flash",
  maker: "google",
  name: "Gemini Omni 1.2 Flash",
  params: {
    aspectRatios: ["16:9", "9:16"],
    durations: seconds(3, 15),
    resolutions: ["360p", "720p", "1080p", "4k"],
    sound: true,
    startImage: true,
  },
};

const KNOWN_VIDEO_MODELS: KnownMediaModels<
  VideoGenerationProviderType,
  AIGatewayVideoModel.Type
> = {
  google: { defaultId: OMNI.id, models: [OMNI] },
  "grok-account": GROK,
  openrouter: {
    // Takes a starting picture, which the cheaper Muse Video 2 doesn't. Gemini
    // Omni's one route there answers every request with a 400.
    defaultId: "x-ai/grok-imagine-video-1.5",
    models: [{ ...GROK_VIDEO, id: "x-ai/grok-imagine-video-1.5" }],
  },
  vercel: {
    defaultId: "klingai/kling-4.0",
    models: [
      {
        canonicalId: "kling-4.0",
        id: "klingai/kling-4.0",
        maker: "klingai",
        name: "Kling 4.0",
        params: {
          aspectRatios: ["21:9", "16:9", "9:16", "1:1", "4:3", "3:4"],
          durations: seconds(3, 30),
          resolutions: ["720p", "1080p", "4k"],
          sound: true,
          startImage: true,
        },
      },
    ],
  },
  "x-ai": GROK,
};

const VIDEOS = mediaModels({
  catalogs: {
    openrouter: fetchOpenRouterVideoModels,
    vercel: fetchVercelVideoModels,
  },
  // The subscription the person already has before a key billed by the clip.
  firstOrder: ["grok-account", "google", "openrouter", "x-ai", "vercel"],
  known: KNOWN_VIDEO_MODELS,
  makes: makesVideo,
  noParams: {
    aspectRatios: [],
    durations: [],
    resolutions: [],
    sound: false,
    startImage: true,
  },
  noun: "video",
} satisfies MediaKind<VideoGenerationProviderType, AIGatewayVideoModel.Type>);

export const findVideoModel = VIDEOS.find;
export const firstVideoModelURI = VIDEOS.firstURI;
export const listVideoModels = VIDEOS.list;
export const videoModelWords = VIDEOS.words;

/** The video models a kind of connection is known to run, in the picker's order. */
export function knownVideoModels(
  type: VideoGenerationProviderType,
): readonly KnownVideoModel[] {
  return KNOWN_VIDEO_MODELS[type].models;
}

/** The model the app picks for a kind of connection when nobody has chosen one. */
export function defaultVideoModel(type: VideoGenerationProviderType) {
  return defaultMediaModel({ known: KNOWN_VIDEO_MODELS, noun: "video" }, type);
}

/** The length and resolution asked for when the agent names none. */
const DEFAULT_SECONDS = 6;
const DEFAULT_RESOLUTION = "720p";

/** The settings one clip is asked for with, each one the model lists. */
export interface VideoSettings {
  aspectRatio?: string;
  duration: number;
  resolution?: string;
}

/**
 * The settings a clip is made with: what was asked for where the model lists
 * it, the nearest length it lists, and otherwise about six seconds of
 * landscape at 720p. `ignored` names each setting the model doesn't take as
 * asked. With a starting picture the clip keeps the picture's shape, except
 * on a model that makes only wide or tall, which is told which is nearer.
 */
export function resolveVideoSettings({
  asked,
  params,
  startImage,
}: {
  asked: Partial<VideoSettings>;
  params: AIGatewayVideoModel.Params;
  startImage?: { height: number; width: number };
}): { ignored: (keyof VideoSettings)[]; settings: VideoSettings } {
  const { aspectRatios, durations, resolutions } = params;
  const ignored: (keyof VideoSettings)[] = [];
  const listed = (
    knob: "aspectRatio" | "resolution",
    values: string[],
  ): string | undefined => {
    const wanted = asked[knob];
    if (wanted === undefined) {
      return undefined;
    }
    const found =
      values.length === 0
        ? wanted
        : values.find((value) => sameSetting(value, wanted));
    if (found === undefined) {
      ignored.push(knob);
    }
    return found;
  };

  const wantedSeconds = asked.duration ?? DEFAULT_SECONDS;
  const duration = durations.reduce(
    (nearest, each) =>
      Math.abs(each - wantedSeconds) < Math.abs(nearest - wantedSeconds)
        ? each
        : nearest,
    durations[0] ?? wantedSeconds,
  );
  if (asked.duration !== undefined && duration !== asked.duration) {
    ignored.push("duration");
  }

  const isWide = !startImage || startImage.width >= startImage.height;
  const shape = isWide ? "16:9" : "9:16";
  const picksShape = !startImage || aspectRatios.length === 2;
  const aspectRatio =
    listed("aspectRatio", aspectRatios) ??
    (picksShape && aspectRatios.includes(shape) ? shape : undefined);
  const resolution =
    listed("resolution", resolutions) ??
    resolutions.find((value) => sameSetting(value, DEFAULT_RESOLUTION));

  return {
    ignored,
    settings: {
      ...(aspectRatio && { aspectRatio }),
      duration,
      ...(resolution && { resolution }),
    },
  };
}

/** The short edge in pixels each spelling of a resolution stands for. */
const SHORT_EDGE: Record<string, number> = {
  "2k": 1440,
  "4k": 2160,
  fhd: 1080,
  hd: 720,
  qhd: 1440,
  uhd: 2160,
};

/** The short edge a resolution stands for, or undefined for one not known. */
export function shortEdgeOf(resolution: string): number | undefined {
  const name = resolution.toLowerCase();
  const lines = /^(\d+)p$/.exec(name)?.[1];
  return lines ? Number(lines) : SHORT_EDGE[name];
}

function sameSetting(a: string, b: string): boolean {
  const edge = shortEdgeOf(a);
  return (
    a.toLowerCase() === b.toLowerCase() ||
    (edge !== undefined && edge === shortEdgeOf(b))
  );
}

/** What the selected video model takes, for the agent's system information. */
export function describeVideoParameters({
  params,
}: Pick<AIGatewayVideoModel.Type, "params">): string {
  const { aspectRatios, durations, resolutions, sound, startImage } = params;
  const [shortest, longest] = [durations[0], durations.at(-1)];
  const isEveryLength =
    shortest !== undefined &&
    longest !== undefined &&
    durations.length === longest - shortest + 1;
  return [
    "The selected video model takes:",
    durations.length > 0 &&
      `- duration: ${isEveryLength && shortest !== longest ? `${shortest} to ${longest}` : durations.join(", ")} seconds`,
    aspectRatios.length > 0 &&
      `- aspectRatio: one of ${aspectRatios.join(", ")}`,
    resolutions.length > 0 && `- resolution: one of ${resolutions.join(", ")}`,
    startImage
      ? "- startImage: a picture the clip starts from"
      : "It can't start from a picture.",
    sound
      ? "Its clips have sound: describe any speech, music or effects in the prompt."
      : "Its clips may have no sound.",
  ]
    .filter((line) => typeof line === "string")
    .join("\n");
}
