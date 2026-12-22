import { aiGatewayApp } from "@instrument-org/ai-gateway";
import { type WorkspaceInput } from "@instrument-org/workspace/electron";

import {
  refreshExpiredTokens,
  replaceRefusedToken,
} from "@/electron-main/lib/chatgpt-account";
import {
  getAIProviderConfigs,
  unavailableProviderConfigIds,
} from "@/electron-main/lib/get-ai-provider-configs";
import { getSignedInUser } from "@/electron-main/lib/get-signed-in-user";
import {
  refreshExpiredGrokTokens,
  replaceRefusedGrokToken,
} from "@/electron-main/lib/grok-account";
import {
  isHostedFeatureAvailable,
  isPlatformSearchForEveryModel,
} from "@/electron-main/lib/hosted-features";
import {
  hostedLeases,
  hostedLimiter,
} from "@/electron-main/lib/hosted-limiter";
import { imageModelURIForUse } from "@/electron-main/lib/image-model";
import { modelsWrittenByWorkspace } from "@/electron-main/lib/main-state/models";
import { effectiveDefaultModelURI } from "@/electron-main/lib/set-default-model";
import { videoModelURIForUse } from "@/electron-main/lib/video-model";
import { searchWeb } from "@/electron-main/platform-api/web-search";

/** The model connections, what is known of their models, and the platform's hosted services. */
export function modelsInput(): Pick<
  WorkspaceInput,
  | "aiGatewayApp"
  | "defaultModelURI"
  | "getAIProviderConfigs"
  | "getUser"
  | "hostedLimiter"
  | "imageModelCache"
  | "imageModelURI"
  | "isHostedFeatureAvailable"
  | "isPlatformSearchForEveryModel"
  | "modelCache"
  | "modelRoutes"
  | "refreshExpiredCredentials"
  | "replaceRefusedCredential"
  | "videoModelCache"
  | "videoModelURI"
  | "webSearch"
> {
  return {
    aiGatewayApp,
    getAIProviderConfigs,
    defaultModelURI: effectiveDefaultModelURI,
    imageModelCache: modelsWrittenByWorkspace.imageModelCache,
    imageModelURI: imageModelURIForUse,
    videoModelCache: modelsWrittenByWorkspace.videoModelCache,
    videoModelURI: videoModelURIForUse,
    getUser: getSignedInUser,
    modelCache: modelsWrittenByWorkspace.modelCache,
    modelRoutes: {
      ...modelsWrittenByWorkspace.modelRoutes,
      unavailable: unavailableProviderConfigIds,
    },
    hostedLimiter: hostedLeases(hostedLimiter),
    isHostedFeatureAvailable,
    isPlatformSearchForEveryModel,
    refreshExpiredCredentials: async (providerConfigId) => {
      await Promise.all([
        refreshExpiredTokens(providerConfigId),
        refreshExpiredGrokTokens(providerConfigId),
      ]);
    },
    replaceRefusedCredential: async (providerConfigId, refusedKey) => {
      const replaced = await Promise.all([
        replaceRefusedToken(providerConfigId, refusedKey),
        replaceRefusedGrokToken(providerConfigId, refusedKey),
      ]);
      return replaced.some(Boolean);
    },
    webSearch: searchWeb,
  };
}
