import { osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/client/lib/toast";

import { trashChat } from "./chat-actions";
import { type Chat } from "./chats";
import { toastWithUndo } from "./undo-offers";

/**
 * Deletes a chat with every task it started, with no question first: its
 * row goes at once, and a toast says where it went, with an Undo that puts
 * the chat and its tasks back from the Trash. What its tasks saved into the
 * person's own folders stays where it is.
 */
export function useDeleteChat() {
  const queryClient = useQueryClient();
  return (chat: Chat, { onDeleted }: { onDeleted?: () => void } = {}) => {
    void deleteChat(queryClient, chat, onDeleted);
  };
}

export async function deleteChat(
  queryClient: QueryClient,
  chat: Chat,
  onDeleted?: () => void,
) {
  // Counted first, since the tasks go with the chat.
  const tasks = await rpcClient.workspace.chats.tasks
    .call({ id: chat.id })
    .then(
      (each) => each.length,
      () => 0,
    );
  let trashed: Awaited<ReturnType<typeof trashChat>>;
  try {
    trashed = await trashChat(queryClient, chat.id);
  } catch (error) {
    toast.error("Couldn’t delete the chat", {
      cause: error,
      description:
        "Close anything using its folders, like an editor, a terminal or a server, and try again.",
    });
    return;
  }
  onDeleted?.();
  const { putBack } = trashed;
  toastWithUndo(
    `Moved “${chat.title}” to the ${osConventions().trash}`,
    putBack === null
      ? null
      : {
          journalIds: putBack,
          undo: () => {
            void putChatBack(chat.id, putBack);
          },
        },
    { description: tasksGoneLine(tasks) },
  );
}

/** What the toast says of the chat's tasks, which went with it; nothing when it started none. */
export function tasksGoneLine(tasks: number) {
  if (tasks === 0) {
    return undefined;
  }
  return tasks === 1
    ? "The task it started went too."
    : `The ${tasks} tasks it started went too.`;
}

async function putChatBack(id: ChatId, putBack: string[]) {
  try {
    await rpcClient.workspace.chats.putBack.call({ id, putBack });
  } catch (error) {
    toast.error("Couldn’t put the chat back", { cause: error });
  }
}
