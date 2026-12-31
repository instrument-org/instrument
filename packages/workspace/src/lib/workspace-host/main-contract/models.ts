import { effectiveDefaultModelURI } from "../../model-access/default-model";
import {
  chatGPTAccountPeople,
  chatGPTAccountSubjects,
  refreshExpiredTokens,
  replaceRefusedToken,
  signedOutChatGPTAccounts,
} from "../../model-access/chatgpt-account";
import {
  grokAccountSubjects,
  refreshExpiredGrokTokens,
  replaceRefusedGrokToken,
  signedOutGrokAccounts,
} from "../../model-access/grok-account";
import { accountFingerprint } from "../../model-access/account-fingerprint";
import { mediaModelURIForUse } from "../../model-access/media-model";
import { modelRoutes } from "../../model-access/model-routes";
import {
  accountConnections,
  disabledConnectionIds,
  keyConnections,
} from "../../model-access/provider-connections";
import { type ModelAccess } from "../../model-access/model-access";
import { type ModelCaches } from "../../model-access/model-caches";
import { type FromMain, type MainClient } from "./from-main";

/**
 * The model connections and credentials, the account's state, and what a
 * web search is sent with, as the host reaches them through main: the calls
 * through main's service, and the reads from the host's copy of main's
 * state. The saved keys and the connections turned off are the host's own,
 * in the key file main seals (`provider-connections.ts`), as are the
 * routes, which main keeps (`model-routes.ts`), and the default a new chat
 * starts on and the image and video models are worked out here
 * (`effectiveDefaultModelURI`, `mediaModelURIForUse`). The model caches are
 * the host's files (`model-caches.ts`).
 */
export function modelsFromMain(
  main: FromMain,
  modelCaches: ModelCaches,
): ModelAccess {
  const rows = main.client.models;
  const access: ModelAccess = {
    ...modelCaches,
    accountFingerprints: () => {
      const fingerprints: Record<string, string> = {};
      for (const [id, { email, orgId }] of Object.entries(
        main.state.current().claudeAccountIdentities,
      )) {
        fingerprints[id] = accountFingerprint(
          "claude-account",
          orgId,
          email.toLowerCase(),
        );
      }
      for (const { id, subject } of chatGPTAccountSubjects()) {
        fingerprints[id] = accountFingerprint("chatgpt-account", subject);
      }
      for (const { id, subject } of grokAccountSubjects()) {
        fingerprints[id] = accountFingerprint("grok-account", subject);
      }
      return fingerprints;
    },
    accountState: {
      lastRead: () => main.state.current().hosted.account,
      read: rows.accountState.read,
    },
    claudeAccount: {
      ...rows.claudeAccount,
      isRead: () => main.state.current().claudeAccountsRead,
    },
    defaultModelURI: () => effectiveDefaultModelURI(access),
    disabledProviderConfigIds: disabledConnectionIds,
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
    // Without an Instrument account, the first ChatGPT account signed in for
    // a plan answers, from what its ID token said.
    getUser: async () => {
      const user = await rows.getUser();
      const person = chatGPTAccountPeople().find(({ signedIn }) => signedIn);
      return user ?? (person && { email: person.email, name: person.name });
    },
    imageModelURI: () => mediaModelURIForUse(access, "image-model"),
    keyFiles: rows.keyFiles,
    modelRoutes: {
      ...modelRoutes,
      unavailable: () =>
        new Set([
          ...disabledConnectionIds(),
          ...main.state.current().unavailableProviders,
          ...[...signedOutChatGPTAccounts(), ...signedOutGrokAccounts()].map(
            ({ id }) => id,
          ),
        ]),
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
    storedModelRoutes: storedModelRoutesFromMain(main.client),
    videoModelURI: () => mediaModelURIForUse(access, "video-model"),
  };
  return access;
}

/** Where main keeps the routes between runs, as the host reaches it: each one remembered is a notice. */
export function storedModelRoutesFromMain({
  models: { storedModelRoutes },
}: Pick<MainClient, "models">): NonNullable<ModelAccess["storedModelRoutes"]> {
  return {
    read: storedModelRoutes.read,
    remember: (key, providerConfigId) => {
      void storedModelRoutes.remember(key, providerConfigId);
    },
  };
}
