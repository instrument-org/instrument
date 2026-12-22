import { type AIGatewayImageModel } from "../schemas/image-model";
import { type AIGatewayModel } from "../schemas/model";
import { type AIGatewayVideoModel } from "../schemas/video-model";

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
 * Each connection's image or video models as last listed, by its
 * `cacheIdentifier`, served when its list can't be read (a provider's catalog
 * offline).
 */
export interface MediaModelCache<Model> {
  read(cacheIdentifier: string): Model[] | undefined;
  write(cacheIdentifier: string, models: Model[]): void;
}

export type ImageModelCache = MediaModelCache<AIGatewayImageModel.Type>;
export type VideoModelCache = MediaModelCache<AIGatewayVideoModel.Type>;

export const noopImageModelCache: ImageModelCache = {
  read() {
    return;
  },
  write() {
    return;
  },
};
