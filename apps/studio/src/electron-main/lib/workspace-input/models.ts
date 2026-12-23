import {
  noteReportedContextLength,
  noteReportedFastMode,
} from "@instrument-org/ai-gateway/electron";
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
  noteHostedRefusal,
} from "@/electron-main/lib/hosted-features";
import {
  hostedLeases,
  hostedLimiter,
} from "@/electron-main/lib/hosted-limiter";
import { imageModelURIForUse } from "@/electron-main/lib/image-model";
import { effectiveDefaultModelURI } from "@/electron-main/lib/set-default-model";
import { videoModelURIForUse } from "@/electron-main/lib/video-model";
import { platformSearchRequest } from "@/electron-main/platform-api/web-search";
import { diskImageModelCache } from "@/electron-main/stores/machine/image-model-cache";
import { diskModelCache } from "@/electron-main/stores/machine/model-cache";
import { diskVideoModelCache } from "@/electron-main/stores/machine/video-model-cache";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";

/**
 * The model connections, what is known of their models, the platform's
 * hosted services, and what a web search through it is sent with.
 */
export function modelsInput(): Pick<
  WorkspaceInput,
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
  | "noteHostedRefusal"
  | "noteReportedContextLength"
  | "noteReportedFastMode"
  | "platformSearchRequest"
  | "refreshExpiredCredentials"
  | "replaceRefusedCredential"
  | "videoModelCache"
  | "videoModelURI"
> {
  return {
    getAIProviderConfigs,
    defaultModelURI: effectiveDefaultModelURI,
    imageModelCache: diskImageModelCache,
    imageModelURI: imageModelURIForUse,
    videoModelCache: diskVideoModelCache,
    videoModelURI: videoModelURIForUse,
    getUser: getSignedInUser,
    modelCache: diskModelCache,
    modelRoutes: {
      ...workspaceModelRoutes,
      unavailable: unavailableProviderConfigIds,
    },
    hostedLimiter: hostedLeases(hostedLimiter),
    isHostedFeatureAvailable,
    isPlatformSearchForEveryModel,
    noteHostedRefusal: (refusal) => {
      noteHostedRefusal(refusal);
    },
    noteReportedContextLength,
    noteReportedFastMode,
    platformSearchRequest,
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
  };
}
