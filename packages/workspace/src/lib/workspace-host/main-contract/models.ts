import { publisher } from "../../../rpc/publisher";
import { effectiveDefaultModelURI } from "../../model-access/default-model";
import {
  refreshExpiredTokens,
  replaceRefusedToken,
} from "../../model-access/chatgpt-account";
import {
  refreshExpiredGrokTokens,
  replaceRefusedGrokToken,
} from "../../model-access/grok-account";
import { modelRoutes } from "../../model-access/model-routes";
import {
  accountConnections,
  disabledConnectionIds,
  keyConnections,
} from "../../model-access/provider-connections";
import { type WorkspaceInput } from "../../workspace";
import { type FromMain } from "./from-main";

/**
 * The model connections and credentials, the stored default model and the
 * account's state, and what a web search is sent with, as the host reaches
 * them through main: the calls and the default's save through main's
 * service, and the reads from the host's copy of main's state, which has
 * the save at once, held until main has applied it (`FromMain.hold`). The
 * saved keys and the connections turned off are the host's own, in the key
 * file main seals (`provider-connections.ts`), as are the routes, which
 * main keeps (`model-routes.ts`), and the default a new chat starts on is
 * worked out here (`effectiveDefaultModelURI`). The model caches are the
 * host's files (`model-caches.ts`).
 */
export function modelsFromMain(
  main: FromMain,
): Pick<
  WorkspaceInput,
  | "accountState"
  | "allAIProviderConfigs"
  | "claudeAccount"
  | "defaultModelURI"
  | "disabledProviderConfigIds"
  | "forgetMediaModelsOf"
  | "getAIProviderConfigs"
  | "getUser"
  | "imageModelURI"
  | "keyFiles"
  | "mainConnections"
  | "modelRoutes"
  | "noteConnections"
  | "noteSignedOut"
  | "planSignIns"
  | "platformSearchRequest"
  | "refreshExpiredCredentials"
  | "replaceRefusedCredential"
  | "storedDefaultModel"
  | "storedModelRoutes"
  | "videoModelURI"
> {
  const rows = main.client.models;
  return {
    accountState: {
      lastRead: () => main.state.current().hosted.accountState,
      read: rows.accountState.read,
    },
    claudeAccount: {
      ...rows.claudeAccount,
      isRead: () => main.state.current().claudeAccountsRead,
    },
    defaultModelURI: effectiveDefaultModelURI,
    disabledProviderConfigIds: disabledConnectionIds,
    forgetMediaModelsOf: (removed) => {
      void rows.forgetMediaModelsOf(removed);
    },
    allAIProviderConfigs: () => [
      ...main.state.current().providerConfigs,
      ...accountConnections(),
      ...keyConnections(),
    ],
    // Instrument's and Claude's from main, then the ChatGPT and Grok
    // accounts and the saved keys, all but the ones turned off.
    getAIProviderConfigs: () => {
      const disabled = disabledConnectionIds();
      return [
        ...main.state.current().providerConfigs,
        ...accountConnections(),
        ...keyConnections(),
      ].filter(({ id }) => !disabled.has(id));
    },
    getUser: rows.getUser,
    imageModelURI: rows.imageModelURI,
    keyFiles: rows.keyFiles,
    mainConnections: async () => {
      const now = await rows.mainConnections();
      main.takeIn(now);
      return now;
    },
    modelRoutes: {
      ...modelRoutes,
      unavailable: () =>
        new Set([
          ...disabledConnectionIds(),
          ...main.state.current().unavailableProviders,
        ]),
    },
    noteConnections: (connections) => {
      void rows.noteConnections(connections);
    },
    noteSignedOut: (type, accounts) => {
      void rows.noteSignedOut(type, accounts);
    },
    planSignIns: {
      ...rows.planSignIns,
      focusApp: () => {
        void rows.planSignIns.focusApp();
      },
    },
    platformSearchRequest: rows.platformSearchRequest,
    refreshExpiredCredentials: async (providerConfigId) => {
      const refreshed = await Promise.all([
        refreshExpiredTokens(providerConfigId),
        refreshExpiredGrokTokens(providerConfigId),
      ]);
      return refreshed.some(Boolean);
    },
    replaceRefusedCredential: async (providerConfigId, refusedKey) => {
      const replaced = await Promise.all([
        replaceRefusedToken(providerConfigId, refusedKey),
        replaceRefusedGrokToken(providerConfigId, refusedKey),
      ]);
      return replaced.some(Boolean);
    },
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
    storedModelRoutes: {
      read: rows.storedModelRoutes.read,
      remember: (key, providerConfigId) => {
        void rows.storedModelRoutes.remember(key, providerConfigId);
      },
    },
    videoModelURI: rows.videoModelURI,
  };
}
