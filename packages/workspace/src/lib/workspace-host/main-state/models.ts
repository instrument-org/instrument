import {
  type AIGatewayImageModel,
  type AIGatewayModel,
  type AIGatewayProviderConfig,
  type AIGatewayVideoModel,
  type ModelRouteTable,
} from "@instrument-org/ai-gateway";

import { type WorkspaceConfig } from "../../../types";

/** Each connection's models as last listed, by its `cacheIdentifier`: only lists the cache would answer with, none empty. */
export type CachedModels<Model> = Record<string, Model[]>;

/**
 * The model connections, the routes this computer settled on, and what is
 * known of each connection's models, as main reads them
 * (`WorkspaceConfig.getAIProviderConfigs`, `modelRoutes` and the three
 * model caches), for the host to read synchronously.
 */
export interface ModelsState {
  /** The connections every model path reaches (`getAIProviderConfigs`). */
  providerConfigs: AIGatewayProviderConfig.Type[];
  /** The connections this computer has that no model path reaches just now, by id (`modelRoutes.unavailable`). */
  unavailableProviders: string[];
  /** The connections turned off in Settings, by id (`disabledProviderConfigIds`). */
  disabledProviders: string[];
  modelRoutes: ModelRouteTable;
  modelCache: CachedModels<AIGatewayModel.Type>;
  imageModelCache: CachedModels<AIGatewayImageModel.Type>;
  videoModelCache: CachedModels<AIGatewayVideoModel.Type>;
}

/** What a model cache answers for each of `providerConfigs`, by its `cacheIdentifier`. */
function cachedModelsOf<Model>(
  cache: { read(cacheIdentifier: string): Model[] | undefined } | undefined,
  providerConfigs: readonly AIGatewayProviderConfig.Type[],
): CachedModels<Model> {
  return Object.fromEntries(
    providerConfigs.flatMap(({ cacheIdentifier }) => {
      const models = cache?.read(cacheIdentifier);
      return models && models.length > 0 ? [[cacheIdentifier, models]] : [];
    }),
  );
}

/**
 * `ModelsState` read from a config's own functions, as main or a test has
 * it: the caches as they answer for each connection `getAIProviderConfigs`
 * gives. A test's config may leave any of them out.
 */
export function modelsStateOf(
  config: Partial<
    Pick<
      WorkspaceConfig,
      | "disabledProviderConfigIds"
      | "getAIProviderConfigs"
      | "imageModelCache"
      | "modelCache"
      | "modelRoutes"
      | "videoModelCache"
    >
  >,
): ModelsState {
  const providerConfigs = config.getAIProviderConfigs?.() ?? [];
  return {
    disabledProviders: [...(config.disabledProviderConfigIds?.() ?? [])],
    imageModelCache: cachedModelsOf(config.imageModelCache, providerConfigs),
    modelCache: cachedModelsOf(config.modelCache, providerConfigs),
    modelRoutes: config.modelRoutes?.read() ?? {},
    providerConfigs,
    unavailableProviders: [...(config.modelRoutes?.unavailable() ?? [])],
    videoModelCache: cachedModelsOf(config.videoModelCache, providerConfigs),
  };
}
