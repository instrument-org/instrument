import { publisher } from "@/electron-main/rpc/publisher";
import { makesVideo } from "@instrument-org/ai-gateway/electron";

import { getAIProviderConfigs } from "./get-ai-provider-configs";
import { postToHost } from "./workspace-host-client";

const hasVideoProvider = () =>
  getAIProviderConfigs().some(({ type }) => makesVideo(type));

/** Whether the waiting chats have been told of the connections there are. */
let isTold = false;
const holds = new Set<symbol>();

function tellWaitingChats(): void {
  if (!hasVideoProvider()) {
    isTold = false;
    return;
  }
  if (!isTold && holds.size === 0) {
    isTold = true;
    postToHost({ type: "videoProviderConnected" });
  }
}

/**
 * Wakes the chats waiting on something that makes videos once the first such
 * connection is there, wherever the person added it.
 */
export function startVideoProviderWatch(): void {
  isTold = hasVideoProvider();
  publisher.subscribe("provider-config.updated", tellWaitingChats);
}

/**
 * Keeps the waiting chats waiting while a window asks which video model to
 * use, so their clip isn't made on a model the person is about to change.
 * The answer ends it: a connection there by then wakes them, once.
 */
export function holdVideoWake(): () => void {
  const hold = Symbol("video wake hold");
  holds.add(hold);
  return () => {
    if (holds.delete(hold)) {
      tellWaitingChats();
    }
  };
}
