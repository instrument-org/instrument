import { modelDisplayName } from "@instrument-org/ai-gateway/client";
import { OUR_MODELS } from "@instrument-org/shared";

import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";

type ImageModelCount = SessionMessageDataPart.ImageModelCount;

/**
 * The model that made an image: the one served, where an alias such as
 * Instrument's Auto named another.
 */
export function imageModelOf({
  modelId,
  modelIdServed,
}: {
  modelId: string;
  modelIdServed?: string | undefined;
}): string {
  return modelIdServed ?? modelId;
}

/**
 * What an image model is called. Instrument's alias, where no served model
 * was reported, goes by the name the image card gives it.
 */
export function imageModelName(model: string): string {
  return model === OUR_MODELS.image.id
    ? OUR_MODELS.image.name
    : modelDisplayName(model);
}

/** Counts by model, the first model met first. */
export function addImageModels(
  counts: readonly ImageModelCount[],
  more: readonly ImageModelCount[],
): ImageModelCount[] {
  const merged = counts.map((each) => ({ ...each }));
  for (const { count, model } of more) {
    const known = merged.find((each) => each.model === model);
    if (known) {
      known.count += count;
    } else {
      merged.push({ count, model });
    }
  }
  return merged;
}
