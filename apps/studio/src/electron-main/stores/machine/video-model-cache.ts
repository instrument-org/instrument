import { mediaModelCache } from "@/electron-main/stores/machine/media-model-cache";
import {
  AIGatewayVideoModel,
  type VideoModelCache,
} from "@instrument-org/ai-gateway";

export const diskVideoModelCache: VideoModelCache = mediaModelCache({
  model: AIGatewayVideoModel.Schema,
  name: "video-model-cache",
});
