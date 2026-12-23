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
import { getDisabledProviderConfigIds } from "@/electron-main/stores/workspace/provider-configs";
import { workspaceModelRoutes } from "@/electron-main/stores/workspace/state";
import { modelsStateOf } from "@instrument-org/workspace/electron";
import { type ModelsState } from "@instrument-org/workspace/workspace-host-protocol";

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
    modelsStateOf({
      disabledProviderConfigIds: getDisabledProviderConfigIds,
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
