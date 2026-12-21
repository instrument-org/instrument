import { modelDisplayName } from "@instrument-org/ai-gateway/client";
import { OUR_IMAGE_MODELS, OUR_MODELS } from "@instrument-org/shared";

import { makerOfModel } from "@/shared/activity-timeline";

/**
 * What the pill under an image Instrument made says: the model the API served,
 * under its maker's mark, and the setting that chose it where that was Auto (a
 * pinned model chose itself). An image whose output names no served model,
 * from a build before the API reported one, goes by the setting's name.
 */
export function ourImageModelLabel({
  modelId,
  modelIdServed,
}: {
  modelId: string;
  modelIdServed?: string;
}): { maker?: string; name: string; setting?: string } {
  if (!modelIdServed) {
    const pinned = [OUR_IMAGE_MODELS.chatgpt, OUR_IMAGE_MODELS.nanoBanana].find(
      (model) => model.id === modelId,
    );
    return {
      maker: pinned?.maker ?? "openai",
      name: pinned?.name ?? OUR_MODELS.image.name,
    };
  }
  return {
    maker: makerOfModel(modelIdServed),
    name: modelDisplayName(modelIdServed),
    setting:
      modelId === OUR_IMAGE_MODELS.auto.id
        ? OUR_IMAGE_MODELS.auto.name
        : undefined,
  };
}
