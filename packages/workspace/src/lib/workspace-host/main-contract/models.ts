import { type MediaModelCache } from "@instrument-org/ai-gateway";

import { type WorkspaceInput } from "../../../machines/workspace";
import { WEB_SEARCH_CANCELED } from "../../../schemas/web-search";
import { type WorkspaceConfig } from "../../../types";
import { type CachedModels } from "../main-state/models";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "./rows";

/** The model connections, credentials and caches: the rows main serves the host, by their place in the config. */
export const modelsRows = rowTable<WorkspaceConfig>()({
  defaultModelURI: "call",
  getUser: "call",
  imageModelCache: { write: "notice" },
  imageModelURI: "call",
  modelCache: { write: "notice" },
  modelRoutes: { remember: "notice" },
  refreshExpiredCredentials: "call",
  replaceRefusedCredential: "call",
  videoModelCache: { write: "notice" },
  videoModelURI: "call",
  webSearch: "call",
});

/**
 * A model cache as the host has it: read from the host's copy of main's
 * state (`cached`), and written to main and to that copy at once
 * (`update`), so a read right after a write has it; main does not send the
 * write back.
 */
function cacheFromMain<Model>({
  cached,
  update,
  write,
}: {
  cached: () => CachedModels<Model>;
  update: (cached: CachedModels<Model>) => void;
  write: (cacheIdentifier: string, models: Model[]) => void;
}): MediaModelCache<Model> {
  return {
    read: (cacheIdentifier) => {
      const lists = cached();
      return Object.hasOwn(lists, cacheIdentifier)
        ? lists[cacheIdentifier]
        : undefined;
    },
    write: (cacheIdentifier, models) => {
      write(cacheIdentifier, models);
      const { [cacheIdentifier]: _written, ...others } = cached();
      // An empty list is a cold cache, which main reads as none.
      update(
        models.length > 0 ? { ...others, [cacheIdentifier]: models } : others,
      );
    },
  };
}

/**
 * The model connections, credentials and caches, as the host reaches them
 * through main: the calls and the cache and route writes over the link,
 * and the reads from the host's copy of main's state.
 */
export function modelsFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  | "defaultModelURI"
  | "getAIProviderConfigs"
  | "getUser"
  | "imageModelCache"
  | "imageModelURI"
  | "modelCache"
  | "modelRoutes"
  | "refreshExpiredCredentials"
  | "replaceRefusedCredential"
  | "videoModelCache"
  | "videoModelURI"
  | "webSearch"
> {
  const rows = rowsFromMain<WorkspaceConfig, typeof modelsRows>(
    modelsRows,
    main.config,
    main.say,
  );
  return {
    defaultModelURI: rows.defaultModelURI,
    getAIProviderConfigs: () => main.state.current().providerConfigs,
    getUser: rows.getUser,
    imageModelCache: cacheFromMain({
      cached: () => main.state.current().imageModelCache,
      update: (imageModelCache) => {
        main.state.update({ imageModelCache });
      },
      write: rows.imageModelCache.write,
    }),
    imageModelURI: rows.imageModelURI,
    modelCache: cacheFromMain({
      cached: () => main.state.current().modelCache,
      update: (modelCache) => {
        main.state.update({ modelCache });
      },
      write: rows.modelCache.write,
    }),
    modelRoutes: {
      read: () => main.state.current().modelRoutes,
      remember: (key, providerConfigId) => {
        rows.modelRoutes.remember(key, providerConfigId);
        const { modelRoutes } = main.state.current();
        if (modelRoutes[key] !== providerConfigId) {
          main.state.update({
            modelRoutes: { ...modelRoutes, [key]: providerConfigId },
          });
        }
      },
      unavailable: () => new Set(main.state.current().unavailableProviders),
    },
    refreshExpiredCredentials: rows.refreshExpiredCredentials,
    replaceRefusedCredential: rows.replaceRefusedCredential,
    videoModelCache: cacheFromMain({
      cached: () => main.state.current().videoModelCache,
      update: (videoModelCache) => {
        main.state.update({ videoModelCache });
      },
      write: rows.videoModelCache.write,
    }),
    videoModelURI: rows.videoModelURI,
    webSearch: async (request) => {
      try {
        return await rows.webSearch(request);
      } catch (error) {
        // Main answers a search its signal ends as canceled, but the call
        // fails here as soon as the signal aborts, before that answer
        // crosses.
        if (request.signal.aborted) {
          return WEB_SEARCH_CANCELED;
        }
        throw error;
      }
    },
  };
}
