import { type ChatId } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";

import { rpcClient } from "@/client/rpc/client";

/** The task list items ticked or unticked in a chat's replies, from any device. */
export function useChecklistTicks(chatId: ChatId) {
  return useQuery(
    rpcClient.workspace.chats.live.ticks.experimental_liveOptions({
      input: { id: chatId },
    }),
  ).data;
}

/** Ticks or unticks an item of a task list in one of a chat's replies. */
export function useTickChecklistItem({ onError }: { onError: () => void }) {
  return useMutation(
    rpcClient.workspace.chats.tick.mutationOptions({ onError }),
  ).mutate;
}
