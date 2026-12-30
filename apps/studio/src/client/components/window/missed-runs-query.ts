import { rpcClient } from "@/client/rpc/client";

/** The scheduled chats that missed a run while the app was closed and have had none since. */
export function missedRunsOptions() {
  return rpcClient.workspace.chats.live.missedRuns.experimental_liveOptions();
}
