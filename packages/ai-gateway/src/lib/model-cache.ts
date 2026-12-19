import { type AIGatewayImageModel } from "../schemas/image-model";
import { type AIGatewayModel } from "../schemas/model";

export interface ModelCache {
  read(cacheIdentifier: string): AIGatewayModel.Type[] | undefined;
  write(cacheIdentifier: string, models: AIGatewayModel.Type[]): void;
}

export const noopModelCache: ModelCache = {
  read() {
    return;
  },
  write() {
    return;
  },
};

/**
 * Each connection's image models as last listed, by its `cacheIdentifier`,
 * served when its list can't be read (OpenRouter's images catalog offline).
 */
export interface ImageModelCache {
  read(cacheIdentifier: string): AIGatewayImageModel.Type[] | undefined;
  write(cacheIdentifier: string, models: AIGatewayImageModel.Type[]): void;
}

export const noopImageModelCache: ImageModelCache = {
  read() {
    return;
  },
  write() {
    return;
  },
};
