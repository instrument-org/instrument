import { type MediaModelCache } from "@instrument-org/ai-gateway";
import { isEqual } from "radashi";

import { publisher } from "../../../rpc/publisher";
import { effectiveDefaultModelURI } from "../../model-access/default-model";
import {
  disabledConnectionIds,
  keyConnections,
} from "../../model-access/provider-connections";
import { type WorkspaceInput } from "../../workspace";
import { type CachedModels } from "../main-state/models";
import { type FromMain } from "./from-main";

/**
 * How long a list equal to the one the host has goes unsent: main dates the
 * chat models' lists by their last write and drops one unwritten for 30
 * days, rewriting an unchanged one once a day (`RESTAMP_MS` in main's model
 * cache), so the host sends an unchanged list that often.
 */
const UNCHANGED_SENT_EVERY_MS = 24 * 60 * 60 * 1000;

/**
 * A model cache as the host has it: read from the host's copy of main's
 * state (`cached`), and written to main and to that copy at once, held
 * there until main has applied the write (`hold`), so a read right after a
 * write has it. A list equal to the one the host already has is sent at
 * most once a day (`UNCHANGED_SENT_EVERY_MS`), since a media catalog is
 * written on every read of it, and main would serialize the whole list each
 * time only to find it unchanged.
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
  const sentAt = new Map<string, number>();
  return {
    read: (cacheIdentifier) => {
      const lists = cached();
      return Object.hasOwn(lists, cacheIdentifier)
        ? lists[cacheIdentifier]
        : undefined;
    },
    write: (cacheIdentifier, models) => {
      const lists = cached();
      const now = Date.now();
      if (
        Object.hasOwn(lists, cacheIdentifier) &&
        isEqual(lists[cacheIdentifier], models) &&
        now - (sentAt.get(cacheIdentifier) ?? -Infinity) <
          UNCHANGED_SENT_EVERY_MS
      ) {
        return;
      }
      sentAt.set(cacheIdentifier, now);
      hold(
        (held) => {
          const { [cacheIdentifier]: _written, ...others } = held;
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
 * The model connections, credentials and caches, the stored default model
 * and the account's state, and what a web search is sent with, as the host
 * reaches them through main: the calls and the cache, route and default
 * writes through main's service, and the reads from the host's copy of
 * main's state, which has each write at once, held until main has applied
 * it (`FromMain.hold`). The saved keys and the connections turned off are
 * the host's own, in the key file main seals (`provider-connections.ts`),
 * and the default a new chat starts on is worked out here
 * (`effectiveDefaultModelURI`).
 */
export function modelsFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  | "accountState"
  | "allAIProviderConfigs"
  | "defaultModelURI"
  | "disabledProviderConfigIds"
  | "forgetMediaModelsOf"
  | "getAIProviderConfigs"
  | "getUser"
  | "imageModelCache"
  | "imageModelURI"
  | "keyFiles"
  | "modelCache"
  | "modelRoutes"
  | "noteConnections"
  | "platformSearchRequest"
  | "refreshExpiredCredentials"
  | "replaceRefusedCredential"
  | "storedDefaultModel"
  | "videoModelCache"
  | "videoModelURI"
> {
  const rows = main.client.models;
  return {
    accountState: {
      lastRead: () => main.state.current().hosted.accountState,
      read: rows.accountState.read,
    },
    defaultModelURI: effectiveDefaultModelURI,
    disabledProviderConfigIds: disabledConnectionIds,
    forgetMediaModelsOf: (removed) => {
      void rows.forgetMediaModelsOf(removed);
    },
    allAIProviderConfigs: () => [
      ...main.state.current().providerConfigs,
      ...keyConnections(),
    ],
    // Instrument's and the accounts' from main, then the saved keys, all
    // but the ones turned off.
    getAIProviderConfigs: () => {
      const disabled = disabledConnectionIds();
      return [
        ...main.state.current().providerConfigs,
        ...keyConnections(),
      ].filter(({ id }) => !disabled.has(id));
    },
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
    keyFiles: rows.keyFiles,
    modelCache: cacheFromMain({
      cached: () => main.state.current().modelCache,
      hold: (written, applied) => {
        main.hold(
          (state) => ({ modelCache: written(state.modelCache) }),
          applied,
        );
        publisher.publish("models.listed", null);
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
      unavailable: () =>
        new Set([
          ...disabledConnectionIds(),
          ...main.state.current().unavailableProviders,
        ]),
    },
    noteConnections: (connections) => {
      void rows.noteConnections(connections);
    },
    platformSearchRequest: rows.platformSearchRequest,
    refreshExpiredCredentials: rows.refreshExpiredCredentials,
    replaceRefusedCredential: rows.replaceRefusedCredential,
    storedDefaultModel: {
      read: () => main.state.current().preferences.storedDefaultModel,
      save: (modelURI, { standsInFor }) => {
        const saved = { modelURI, ...(standsInFor && { standsInFor }) };
        const applied = rows.storedDefaultModel.save(modelURI, {
          standsInFor,
        });
        main.hold(
          (state) => ({
            preferences: { ...state.preferences, storedDefaultModel: saved },
          }),
          applied,
        );
        publisher.publish("defaultModel.changed", null);
        return applied;
      },
    },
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
  };
}
