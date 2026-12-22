import { publisher } from "@/electron-main/rpc/publisher";
import { makesVideo } from "@instrument-org/ai-gateway";
import { videoProviderConnected } from "@instrument-org/workspace/electron";

import { getAIProviderConfigs } from "./get-ai-provider-configs";

const hasVideoProvider = () =>
  getAIProviderConfigs().some(({ type }) => makesVideo(type));

/**
 * Wakes the chats waiting on something that makes videos once the first such
 * connection is there, wherever the person added it.
 */
export function startVideoProviderWatch(): void {
  let had = hasVideoProvider();
  publisher.subscribe("provider-config.updated", () => {
    const has = hasVideoProvider();
    if (has && !had) {
      videoProviderConnected();
    }
    had = has;
  });
}
