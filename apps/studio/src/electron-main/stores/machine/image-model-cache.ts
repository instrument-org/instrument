import { mediaModelCache } from "@/electron-main/stores/machine/media-model-cache";
import {
  AIGatewayImageModel,
  type ImageModelCache,
} from "@instrument-org/ai-gateway";

export const diskImageModelCache: ImageModelCache = mediaModelCache({
  model: AIGatewayImageModel.Schema,
  name: "image-model-cache",
});
