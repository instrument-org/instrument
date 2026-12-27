import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/**
 * Every connection's chat models, as the workspace's host process lists
 * them, read again as they change. Until the host first answers (a launch,
 * a host run starting again), the list as last listed stands in for it,
 * read from disk by main, so the picker has its models from the first paint.
 */
export function useModelList() {
  const { data: lastListed } = useQuery(
    rpcClient.gateway.models.cached.queryOptions(),
  );
  return useQuery({
    ...rpcClient.workspace.models.live.list.experimental_liveOptions(),
    placeholderData: lastListed ?? undefined,
  });
}

/**
 * Whether opening the picker should ask the providers again: one's list
 * failed, or a local server listed nothing, which a download there changes.
 */
export function worthAskingAgain(
  list: RPCOutput["workspace"]["models"]["list"] | undefined,
) {
  return (
    list !== undefined &&
    (list.errors.length > 0 ||
      list.connections.some(
        ({ id, isLocal }) =>
          isLocal &&
          !list.models.some(({ params }) => params.providerConfigId === id),
      ))
  );
}
