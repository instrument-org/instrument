import { rpcClient } from "@/client/rpc/client";
import { CLOUD_SERVICE_NAMES } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";

/**
 * What an empty list of chats, projects or bookmarks says while other
 * computers' may still be on their way from the cloud service that syncs the
 * Instrument folder, or undefined once an empty list is known to be empty.
 */
export function useCloudWaitTitle(): string | undefined {
  const { data: service } = useQuery(
    rpcClient.workspaces.live.cloudWait.experimental_liveOptions(),
  );
  if (!service) {
    return undefined;
  }
  return service === "other"
    ? "Still syncing"
    : `Waiting for ${CLOUD_SERVICE_NAMES[service]}`;
}
