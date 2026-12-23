import { type ModelsService } from "@instrument-org/workspace/workspace-host-protocol";

import {
  refreshExpiredTokens,
  replaceRefusedToken,
} from "@/electron-main/lib/chatgpt-account";
import { noteHostConnections } from "@/electron-main/lib/get-ai-provider-configs";
import { getSignedInUser } from "@/electron-main/lib/get-signed-in-user";
import { readAccountState } from "@/electron-main/lib/hosted-features";
import {
  refreshExpiredGrokTokens,
  replaceRefusedGrokToken,
} from "@/electron-main/lib/grok-account";
import {
  forgetImageModelOf,
  imageModelURIForUse,
} from "@/electron-main/lib/image-model";
import {
  forgetVideoModelOf,
  videoModelURIForUse,
} from "@/electron-main/lib/video-model";
import { platformSearchRequest } from "@/electron-main/platform-api/web-search";
import { diskImageModelCache } from "@/electron-main/stores/machine/image-model-cache";
import { diskModelCache } from "@/electron-main/stores/machine/model-cache";
import { diskVideoModelCache } from "@/electron-main/stores/machine/video-model-cache";
import { storedDefaultModel } from "@/electron-main/stores/workspace/preferences";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";

import { keyFiles } from "./key-files";

/**
 * The stored default model and the account's state, the image and video
 * default models, what is known of each connection's models, the routes
 * this computer settled on, the account and its tokens, the key files the
 * host keeps the saved keys in, sealed here, and what a web search through
 * the platform is sent with.
 */
export function modelsService(): ModelsService {
  return {
    accountState: { read: readAccountState },
    forgetMediaModelsOf: (removed) => {
      forgetImageModelOf(removed);
      forgetVideoModelOf(removed);
    },
    keyFiles,
    noteConnections: noteHostConnections,
    imageModelCache: diskImageModelCache,
    imageModelURI: imageModelURIForUse,
    videoModelCache: diskVideoModelCache,
    videoModelURI: videoModelURIForUse,
    getUser: getSignedInUser,
    modelCache: diskModelCache,
    modelRoutes: workspaceModelRoutes,
    platformSearchRequest,
    refreshExpiredCredentials: async (providerConfigId) => {
      const refreshed = await Promise.all([
        refreshExpiredTokens(providerConfigId),
        refreshExpiredGrokTokens(providerConfigId),
      ]);
      return refreshed.some(Boolean);
    },
    storedDefaultModel,
    replaceRefusedCredential: async (providerConfigId, refusedKey) => {
      const replaced = await Promise.all([
        replaceRefusedToken(providerConfigId, refusedKey),
        replaceRefusedGrokToken(providerConfigId, refusedKey),
      ]);
      return replaced.some(Boolean);
    },
  };
}
