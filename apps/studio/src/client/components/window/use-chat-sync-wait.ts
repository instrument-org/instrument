import { useNetworkStatus } from "@/client/hooks/use-network-status";
import { useSyncWait } from "@/client/hooks/use-sync-wait";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";

/**
 * How long a chat with no record here has been waited for while it is on its
 * way from a cloud service (`useSyncWait`): while a service the app names
 * (any but `other`) syncs the workspace's folder and the copier lists the chat as one whose records are still
 * coming (`arriving`). Undefined for any other chat with no record, which is
 * called gone as it is anywhere else (`useStaysMissing`), and `asking` while
 * main hasn't answered either question yet, which is no reason to call it
 * gone.
 */
export function useChatSyncWait({
  chatId,
  hasNoRecord,
}: {
  chatId: ChatId;
  hasNoRecord: boolean;
}): "asking" | "not-synced" | "waiting" | undefined {
  const { data: sync } = useQuery({
    ...rpcClient.workspace.storage.live.recordsSync.experimental_liveOptions(),
    enabled: hasNoRecord,
  });
  const { data: folder } = useQuery({
    ...rpcClient.workspaces.folder.queryOptions(),
    enabled: hasNoRecord,
  });
  const isOffline = useNetworkStatus()?.status === "offline";
  const isSynced =
    folder?.cloudService !== undefined && folder.cloudService !== "other";
  const isArriving =
    hasNoRecord && isSynced && sync?.arriving.includes(chatId) === true;
  const wait = useSyncWait({
    isOffline,
    waitingFor: isArriving ? chatId : undefined,
  });
  // Until main has said where the workspace is, and for one a named cloud
  // service syncs what the copier is bringing, the chat is neither waited
  // for nor gone.
  const isAsking =
    hasNoRecord && (folder === undefined || (isSynced && sync === undefined));
  return isAsking ? "asking" : wait;
}
