import {
  type DiskMediaModelCache,
  mediaModelCache,
} from "@/electron-main/stores/machine/media-model-cache";
import { AIGatewayVideoModel } from "@instrument-org/ai-gateway/electron";

export const diskVideoModelCache: DiskMediaModelCache<AIGatewayVideoModel.Type> =
  mediaModelCache({
    model: AIGatewayVideoModel.Schema,
    name: "video-model-cache",
  });
