import { type AIProviderType } from "@instrument-org/shared";

import { RECOMMENDED_VIDEO_MODELS } from "./fetch-models/video-catalogs";
import { knownImageModels } from "./image-capabilities";
import { makesImages, makesVideo } from "./providers/metadata";
import { knownVideoModels } from "./video-models";

/** The most models named beside a provider. */
const MOST_NAMED = 3;

/** The models named beside a provider, and whether it has others. */
export interface MediaModelNames {
  hasMore: boolean;
  names: string[];
}

/** The first image models a key from this provider runs, for one that makes images. */
export function imageModelNames(
  type: AIProviderType,
): MediaModelNames | undefined {
  return makesImages(type)
    ? firstNames(
        knownImageModels(type).filter((model) => !model.replacedBy),
        // Its list comes from a catalog, read once there is a key.
        type === "openrouter",
      )
    : undefined;
}

/** The first video models a key from this provider runs, for one that makes videos. */
export function videoModelNames(
  type: AIProviderType,
): MediaModelNames | undefined {
  if (!makesVideo(type)) {
    return undefined;
  }
  return type === "openrouter" || type === "vercel"
    ? firstNames(RECOMMENDED_VIDEO_MODELS[type], true)
    : firstNames(knownVideoModels(type), false);
}

function firstNames(
  models: readonly { name: string }[],
  isCatalog: boolean,
): MediaModelNames {
  return {
    hasMore: isCatalog || models.length > MOST_NAMED,
    names: models.slice(0, MOST_NAMED).map(({ name }) => name),
  };
}
