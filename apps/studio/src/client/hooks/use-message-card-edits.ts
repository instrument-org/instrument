import {
  type ChatId,
  type MessageCardEdit,
} from "@instrument-org/workspace/client";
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

/** Where each message card pressed or marked done in a chat's replies stands, from its records. */
export function useMessageCardStates(chatId: ChatId) {
  return useQuery(
    rpcClient.workspace.chats.live.cardStates.experimental_liveOptions({
      input: { id: chatId },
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

/** The edits on their way into each chat's records. */
const savesByChat = new Map<ChatId, Set<Promise<void>>>();

/**
 * Settles once the edits made so far in a chat are in its records, where the
 * agent is told of them from, so a message or an answer sent right after an
 * edit goes behind it.
 */
export async function messageCardEditsSaved(chatId: ChatId): Promise<void> {
  await Promise.all(savesByChat.get(chatId) ?? new Set<Promise<void>>());
}

/** Keeps a message card's edit with its chat, or puts the card back as written. */
export function useEditMessageCard({ onError }: { onError: () => void }) {
  const { mutateAsync } = useMutation(
    rpcClient.workspace.chats.cardEdit.mutationOptions(),
  );
  return (edit: { id: ChatId } & MessageCardEdit) => {
    const saves = savesByChat.get(edit.id) ?? new Set<Promise<void>>();
    savesByChat.set(edit.id, saves);
    const save = mutateAsync(edit)
      .catch(onError)
      .finally(() => {
        saves.delete(save);
      });
    saves.add(save);
  };
}
