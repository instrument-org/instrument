import { rpcClient } from "@/client/rpc/client";

/** Every scheduled chat with a run that didn't finish and waits on the person, at most one run each. */
export function unfinishedRunsOptions() {
  return rpcClient.workspace.chats.live.unfinishedRuns.experimental_liveOptions();
}
