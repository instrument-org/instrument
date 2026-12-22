import { type MediaModelCache } from "@instrument-org/ai-gateway";

import { type WorkspaceInput } from "../../../machines/workspace";
import { WEB_SEARCH_CANCELED } from "../../../schemas/web-search";
import { type WorkspaceConfig } from "../../../types";
import { type CachedModels } from "../main-state/models";
import { type FromMain } from "./from-main";
import { rowsFromMain, rowTable } from "../crossing";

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
 * state (`cached`), and written to main and to that copy at once, held
 * there until main has applied the write (`hold`), so a read right after a
 * write has it.
 */
function cacheFromMain<Model>({
  cached,
  hold,
  write,
}: {
  cached: () => CachedModels<Model>;
  hold: (
    written: (cached: CachedModels<Model>) => CachedModels<Model>,
    applied: Promise<void>,
  ) => void;
  write: (cacheIdentifier: string, models: Model[]) => Promise<void>;
}): MediaModelCache<Model> {
  return {
    read: (cacheIdentifier) => {
      const lists = cached();
      return Object.hasOwn(lists, cacheIdentifier)
        ? lists[cacheIdentifier]
        : undefined;
    },
    write: (cacheIdentifier, models) => {
      hold(
        (lists) => {
          const { [cacheIdentifier]: _written, ...others } = lists;
          // An empty list is a cold cache, which main reads as none.
          return models.length > 0
            ? { ...others, [cacheIdentifier]: models }
            : others;
        },
        write(cacheIdentifier, models),
      );
    },
  };
}

/**
 * The model connections, credentials and caches, as the host reaches them
 * through main: the calls and the cache and route writes over the link,
 * and the reads from the host's copy of main's state, which has each write
 * at once, held until main has applied it (`FromMain.hold`).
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
      hold: (written, applied) => {
        main.hold(
          (state) => ({ imageModelCache: written(state.imageModelCache) }),
          applied,
        );
      },
      write: rows.imageModelCache.write,
    }),
    imageModelURI: rows.imageModelURI,
    modelCache: cacheFromMain({
      cached: () => main.state.current().modelCache,
      hold: (written, applied) => {
        main.hold(
          (state) => ({ modelCache: written(state.modelCache) }),
          applied,
        );
      },
      write: rows.modelCache.write,
    }),
    modelRoutes: {
      read: () => main.state.current().modelRoutes,
      remember: (key, providerConfigId) => {
        main.hold(
          (state) => ({
            modelRoutes: { ...state.modelRoutes, [key]: providerConfigId },
          }),
          rows.modelRoutes.remember(key, providerConfigId),
        );
      },
      unavailable: () => new Set(main.state.current().unavailableProviders),
    },
    refreshExpiredCredentials: rows.refreshExpiredCredentials,
    replaceRefusedCredential: rows.replaceRefusedCredential,
    videoModelCache: cacheFromMain({
      cached: () => main.state.current().videoModelCache,
      hold: (written, applied) => {
        main.hold(
          (state) => ({ videoModelCache: written(state.videoModelCache) }),
          applied,
        );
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
