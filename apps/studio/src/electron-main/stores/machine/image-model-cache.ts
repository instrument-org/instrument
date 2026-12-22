import {
  type DiskMediaModelCache,
  mediaModelCache,
} from "@/electron-main/stores/machine/media-model-cache";
import { AIGatewayImageModel } from "@instrument-org/ai-gateway/electron";

export const diskImageModelCache: DiskMediaModelCache<AIGatewayImageModel.Type> =
  mediaModelCache({
    model: AIGatewayImageModel.Schema,
    name: "image-model-cache",
  });
