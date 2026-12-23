import {
  getAllAIProviderConfigs,
  mainProviderConfigs,
  signedOutProviderConfigIds,
} from "@/electron-main/lib/get-ai-provider-configs";
import { publisher } from "@/electron-main/rpc/publisher";
import { diskImageModelCache } from "@/electron-main/stores/machine/image-model-cache";
import {
  diskModelCache,
  onModelCacheWritten,
} from "@/electron-main/stores/machine/model-cache";
import { diskVideoModelCache } from "@/electron-main/stores/machine/video-model-cache";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";
import { modelsStateOf } from "@instrument-org/workspace/electron";
import { type ModelsState } from "@instrument-org/workspace/workspace-host-protocol";

import { readOnChange } from "./read-on-change";

/**
 * Main's events after which its connections, the routes or the caches it
 * sends may have changed: the host telling of its saved keys (whose cached
 * lists go too), the Instrument sign-in, each account's sign-in or token,
 * an account signed out without the person asking (the notices), and a
 * route remembered.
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

/** The connections main signs in to, the accounts signed out, and the routes, as main reads them now. */
function connectionsNow(): Pick<
  ModelsState,
  "modelRoutes" | "providerConfigs" | "unavailableProviders"
> {
  return {
    modelRoutes: workspaceModelRoutes.read(),
    providerConfigs: mainProviderConfigs(),
    unavailableProviders: [...signedOutProviderConfigIds()],
  };
}

/**
 * Main's state of the model connections, routes and caches, as the host
 * reads it: read again after any of `CHANGE_EVENTS` and each list written
 * to a cache, and the connections and routes after each call to main that
 * may change them with no event (`check`), an account's token refreshed.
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
    modelsStateOf(
      {
        getAIProviderConfigs: mainProviderConfigs,
        imageModelCache: diskImageModelCache,
        modelCache: diskModelCache,
        modelRoutes: {
          ...workspaceModelRoutes,
          unavailable: signedOutProviderConfigIds,
        },
        videoModelCache: diskVideoModelCache,
      },
      // The saved keys' lists too, which the host has no copy of otherwise.
      { cachedFor: getAllAIProviderConfigs() },
    ),
  readChecked: connectionsNow,
});
