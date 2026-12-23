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
 * The connections main signs in to, the routes this computer settled on,
 * and what is known of each connection's models, as main reads them
 * (`WorkspaceConfig.getAIProviderConfigs`, `modelRoutes` and the three
 * model caches), for the host to read synchronously. The saved keys and
 * the connections turned off are the host's own (`provider-connections.ts`).
 */
export interface ModelsState {
  /** The connections main signs in to: Instrument's and the accounts', whether turned off or not (`getAIProviderConfigs`). */
  providerConfigs: AIGatewayProviderConfig.Type[];
  /** The accounts signed out without the person asking, by id (`modelRoutes.unavailable`). */
  unavailableProviders: string[];
  modelRoutes: ModelRouteTable;
  modelCache: CachedModels<AIGatewayModel.Type>;
  imageModelCache: CachedModels<AIGatewayImageModel.Type>;
  videoModelCache: CachedModels<AIGatewayVideoModel.Type>;
}

/** What a model cache answers for each of `providerConfigs`, by its `cacheIdentifier`. */
function cachedModelsOf<Model>(
  cache: { read(cacheIdentifier: string): Model[] | undefined } | undefined,
  providerConfigs: readonly { cacheIdentifier: string }[],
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
 * gives, and for each of `cachedFor` (the saved keys main was told of). A
 * test's config may leave any of them out.
 */
export function modelsStateOf(
  config: Partial<
    Pick<
      WorkspaceConfig,
      | "getAIProviderConfigs"
      | "imageModelCache"
      | "modelCache"
      | "modelRoutes"
      | "videoModelCache"
    >
  >,
  {
    cachedFor = [],
  }: { cachedFor?: readonly { cacheIdentifier: string }[] } = {},
): ModelsState {
  const providerConfigs = config.getAIProviderConfigs?.() ?? [];
  const cached = [...providerConfigs, ...cachedFor];
  return {
    imageModelCache: cachedModelsOf(config.imageModelCache, cached),
    modelCache: cachedModelsOf(config.modelCache, cached),
    modelRoutes: config.modelRoutes?.read() ?? {},
    providerConfigs,
    unavailableProviders: [...(config.modelRoutes?.unavailable() ?? [])],
    videoModelCache: cachedModelsOf(config.videoModelCache, cached),
  };
}
