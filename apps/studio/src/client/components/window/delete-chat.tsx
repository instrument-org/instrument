import { deleteChatModalAtom } from "@/client/atoms/delete-chat-modal";
import { rpcClient } from "@/client/rpc/client";
import { aboutChat } from "@/client/components/toast-leads";
import { type ChatId } from "@instrument-org/workspace/client";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/client/lib/toast";
import { useSetAtom } from "jotai";

import { paintChatRow } from "./chat-list-query";
import { type Chat } from "./chats";
import { toastWithUndo, withdrawUndoOffer } from "./undo-offers";

/**
 * Deletes a chat with every task it started: its row goes at once, and a
 * toast says so, with an Undo that puts the chat and its tasks back. It can
 * be put back later too, from Settings, search and a tab still on it. A chat
 * at work asks first (`DeleteChatModal`), since the delete stops its turn
 * and what it left running for good.
 */
export function useDeleteChat() {
  const queryClient = useQueryClient();
  const ask = useSetAtom(deleteChatModalAtom);
  return (chat: Chat, { onDeleted }: { onDeleted?: () => void } = {}) => {
    void isAtWork(chat).then((atWork) => {
      if (atWork) {
        ask({ chat, ...(onDeleted ? { onDeleted } : {}) });
      } else {
        void deleteChat(queryClient, chat, onDeleted);
      }
    });
  };
}

/** Whether deleting the chat stops something: its turn or a task's, or a process it left running. */
async function isAtWork(chat: Chat) {
  if (isTurnRunning(chat)) {
    return true;
  }
  const running = await rpcClient.workspace.chats.backgroundProcesses.list
    .call({ id: chat.id })
    .catch(() => []);
  return running.length > 0;
}

/** Whether the chat's turn or one of its tasks' is running, as the chat list has it. */
export function isTurnRunning(chat: Pick<Chat, "status" | "working">) {
  return chat.working || chat.status === "working";
}

/** The chats this window is deleting now, so a second Delete while the first is on its way does nothing. */
const deleting = new Set<ChatId>();

export async function deleteChat(
  queryClient: QueryClient,
  chat: Chat,
  onDeleted?: () => void,
) {
  if (deleting.has(chat.id)) {
    return;
  }
  deleting.add(chat.id);
  try {
    await deleteAndOfferUndo(queryClient, chat, onDeleted);
  } finally {
    deleting.delete(chat.id);
  }
}

async function deleteAndOfferUndo(
  queryClient: QueryClient,
  chat: Chat,
  onDeleted?: () => void,
) {
  const tasks = rpcClient.workspace.chats.tasks.call({ id: chat.id }).then(
    (each) => each.length,
    () => 0,
  );
  try {
    await deleteChatNow(queryClient, chat.id);
  } catch (error) {
    toast.error("Couldn’t delete the chat", {
      action: {
        label: "Try again",
        onClick: () => {
          void deleteChat(queryClient, chat, onDeleted);
        },
      },
      cause: error,
      line: chat.title,
    });
    return;
  }
  onDeleted?.();
  toastWithUndo(
    "Deleted the chat",
    {
      journalIds: [chat.id],
      undo: () => {
        void putChatBack(queryClient, chat);
      },
    },
    aboutChat(chat.title, await tasks),
  );
}

/**
 * Deletes a chat with every task it started: its row leaves the list at once
 * and stays out until the list has it gone, and a tab still on it reads that
 * it is deleted. Throws where it could not be deleted, the row back in the
 * list.
 */
export async function deleteChatNow(queryClient: QueryClient, id: ChatId) {
  const painting = paintChatRow(queryClient, id, "gone");
  try {
    painting.landed(await rpcClient.workspace.chats.delete.call({ id }));
  } catch (error) {
    painting.failed();
    throw error;
  }
  void readSessionAgain(queryClient, id);
}

/** Puts a deleted chat back in the list with its tasks. Throws where it could not be. */
export async function putChatBackNow(queryClient: QueryClient, id: ChatId) {
  await rpcClient.workspace.chats.putBack.call({ id });
  withdrawUndoOffer(id);
  void readSessionAgain(queryClient, id);
}

/** Puts a deleted chat back in the list with its tasks, saying so where it could not be. */
export async function putChatBack(
  queryClient: QueryClient,
  { id, title }: Pick<Chat, "id" | "title">,
) {
  try {
    await putChatBackNow(queryClient, id);
  } catch (error) {
    toast.error("Couldn’t restore the chat", { cause: error, line: title });
    // Its folder may have gone since, moved to the Trash by an older build.
    void readSessionAgain(queryClient, id);
  }
}

/** Has a tab on a chat the list does not have ask again whether it is deleted. */
function readSessionAgain(queryClient: QueryClient, id: ChatId) {
  return queryClient.invalidateQueries({
    queryKey: rpcClient.workspace.chats.session.queryKey({ input: { id } }),
  });
}
