import {
  getAIProviderConfigs,
  unavailableProviderConfigIds,
} from "@/electron-main/lib/get-ai-provider-configs";
import { publisher } from "@/electron-main/rpc/publisher";
import { diskImageModelCache } from "@/electron-main/stores/machine/image-model-cache";
import {
  diskModelCache,
  onModelCacheWritten,
} from "@/electron-main/stores/machine/model-cache";
import { diskVideoModelCache } from "@/electron-main/stores/machine/video-model-cache";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";
import {
  type ImageModelCache,
  type MediaModelCache,
  type ModelCache,
  type ModelRoutes,
  type VideoModelCache,
} from "@instrument-org/ai-gateway";
import {
  type ModelsState,
  modelsStateOf,
} from "@instrument-org/workspace/electron";

import { readOnChange } from "./read-on-change";

/**
 * Main's events after which what `getAIProviderConfigs` and the routes read
 * may have changed: a saved key or a connection turned off or on, the
 * Instrument sign-in, each account's sign-in or token, an account signed
 * out without the person asking (the notices), and a route remembered.
 */
const CHANGE_EVENTS = [
  "chatgpt-account.updated",
  "claude-account.updated",
  "grok-account.updated",
  "model-routes.updated",
  "notices.updated",
  "provider-config.updated",
  "session.apiBearerToken.updated",
] as const;

/** The connections every model path reaches, those it does not just now, and the routes, as main reads them now. */
function connectionsNow(): Pick<
  ModelsState,
  "modelRoutes" | "providerConfigs" | "unavailableProviders"
> {
  return {
    modelRoutes: workspaceModelRoutes.read(),
    providerConfigs: getAIProviderConfigs(),
    unavailableProviders: [...unavailableProviderConfigIds()],
  };
}

/**
 * Main's state of the model connections, routes and caches, as the host
 * reads it: read again after any of `CHANGE_EVENTS` and each list written
 * to a cache, and the connections and routes after each answer main gives
 * the host (`check`), for a change that comes with no event.
 */
export const modelsState = readOnChange<ModelsState>({
  onChange: (readSoon) => {
    const stops = [
      ...CHANGE_EVENTS.map((event) => publisher.subscribe(event, readSoon)),
      onModelCacheWritten(readSoon),
      diskImageModelCache.onWritten(readSoon),
      diskVideoModelCache.onWritten(readSoon),
    ];
    return () => {
      for (const stop of stops) {
        stop();
      }
    };
  },
  read: () =>
    modelsStateOf({
      getAIProviderConfigs,
      imageModelCache: diskImageModelCache,
      modelCache: diskModelCache,
      modelRoutes: {
        ...workspaceModelRoutes,
        unavailable: unavailableProviderConfigIds,
      },
      videoModelCache: diskVideoModelCache,
    }),
  readChecked: connectionsNow,
});

/**
 * `cache` as the workspace writes it: each list also taken as already in
 * the host's copy of the cache, which `listsIn` finds in what was sent and
 * `asSent` puts back.
 */
function cacheWrittenByWorkspace<Model>(
  cache: MediaModelCache<Model>,
  {
    asSent,
    listsIn,
  }: {
    asSent: (lists: Record<string, Model[]>) => Partial<ModelsState>;
    listsIn: (sent: ModelsState) => Record<string, Model[]>;
  },
): MediaModelCache<Model> {
  return {
    read: (cacheIdentifier) => cache.read(cacheIdentifier),
    write: (cacheIdentifier, models) => {
      cache.write(cacheIdentifier, models);
      modelsState.writtenByWorkspace((sent) => {
        const { [cacheIdentifier]: _written, ...others } = listsIn(sent);
        // An empty list is a cold cache, which the host's copy leaves out.
        return asSent(
          models.length > 0 ? { ...others, [cacheIdentifier]: models } : others,
        );
      });
    },
  };
}

/**
 * The model caches and routes as the workspace writes them: to main's own,
 * each write also taken as already in the host's copy of main's state,
 * which the host writes first, so main never pushes a write of the host's
 * back to it.
 */
export const modelsWrittenByWorkspace: {
  imageModelCache: ImageModelCache;
  modelCache: ModelCache;
  modelRoutes: Omit<ModelRoutes, "unavailable">;
  videoModelCache: VideoModelCache;
} = {
  imageModelCache: cacheWrittenByWorkspace(diskImageModelCache, {
    asSent: (imageModelCache) => ({ imageModelCache }),
    listsIn: (sent) => sent.imageModelCache,
  }),
  modelCache: cacheWrittenByWorkspace(diskModelCache, {
    asSent: (modelCache) => ({ modelCache }),
    listsIn: (sent) => sent.modelCache,
  }),
  modelRoutes: {
    read: () => workspaceModelRoutes.read(),
    remember: (key, providerConfigId) => {
      workspaceModelRoutes.remember(key, providerConfigId);
      modelsState.writtenByWorkspace((sent) => ({
        modelRoutes: { ...sent.modelRoutes, [key]: providerConfigId },
      }));
    },
  },
  videoModelCache: cacheWrittenByWorkspace(diskVideoModelCache, {
    asSent: (videoModelCache) => ({ videoModelCache }),
    listsIn: (sent) => sent.videoModelCache,
  }),
};
