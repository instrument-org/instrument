import { type ChatId } from "@instrument-org/workspace/client";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";

import { rpcClient } from "@/client/rpc/client";

/** The message cards that stand edited in a chat's replies, from any device. */
export function useMessageCardEdits(chatId: ChatId | undefined) {
  return useQuery(
    rpcClient.workspace.chats.live.cardEdits.experimental_liveOptions({
      input: chatId === undefined ? skipToken : { id: chatId },
    }),
  ).data;
}

/** What the person changed in a chat's replies that its agent has yet to be told. */
export function useUntoldEdits(chatId: ChatId) {
  return useQuery(
    rpcClient.workspace.chats.live.untoldEdits.experimental_liveOptions({
      input: { id: chatId },
    }),
  ).data;
}

/** Keeps a message card's edit with its chat, or puts the card back as written. */
export function useEditMessageCard({ onError }: { onError: () => void }) {
  return useMutation(
    rpcClient.workspace.chats.cardEdit.mutationOptions({ onError }),
  ).mutate;
}
