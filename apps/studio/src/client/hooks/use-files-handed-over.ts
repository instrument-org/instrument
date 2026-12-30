import { rpcClient } from "@/client/rpc/client";
import { useQuery } from "@tanstack/react-query";

/** How long the last answer stands before a surface that opens asks again. */
const FRESH_MS = 15_000;

/** Every file the chats' replies handed over that is on this computer, the chat that replied last first. */
export function useFilesHandedOver({ enabled = true } = {}) {
  const { data } = useQuery({
    ...rpcClient.workspace.chats.files.handedOver.queryOptions(),
    enabled,
    staleTime: FRESH_MS,
  });
  return data ?? [];
}
