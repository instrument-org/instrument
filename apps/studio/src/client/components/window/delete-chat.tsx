import {
  chatsCameBack,
  chatsLeft,
  isKnownDeleted,
} from "@/client/atoms/deleted-chats";
import { deleteChatModalAtom } from "@/client/atoms/delete-chat-modal";
import { rpcClient } from "@/client/rpc/client";
import { LinkClosedError } from "@/client/rpc/host-link";
import { aboutChat, firstAndMore } from "@/client/components/toast-leads";
import { displayLocale } from "@/client/lib/display-locale";
import { toast } from "@/client/lib/toast";
import type { ToastOptions } from "@/client/lib/toast-list";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { type ChatId } from "@instrument-org/workspace/client";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { sleep } from "radashi";

import { paintChatRow } from "./chat-list-query";
import { type Chat } from "./chats";

/** A chat as deleting it takes one: which it is, and the title a toast names it by. */
export type ChatToDelete = Pick<Chat, "id" | "title">;

/** What a question before a delete says of the work folders that go with it. */
export const WORKING_FILES_GO = {
  many: "Their working files will be deleted too.",
  one: "Its working files will be deleted too.",
};

/** How long a press of Delete waits on a chat's tasks being counted before it goes without. */
const COUNT_WAIT_MS = 100;
/** How long it waits on hearing whether the chat's work folder is worth asking about, before it asks nothing. */
const WORK_FOLDER_WAIT_MS = 50;

/**
 * Deletes a chat with every task it started: its row and its tabs go and a
 * toast says so, all at the press. The toast's Undo is the way back, for as
 * long as it is up; after it the chat is removed for good, with its work
 * folder. It asks first (`DeleteChatModal`) of a chat at work, since the
 * delete stops its turn and what it left running for good, and of one whose
 * work folder has a file the person was handed that is nowhere else.
 */
export function useDeleteChat() {
  const queryClient = useQueryClient();
  const ask = useSetAtom(deleteChatModalAtom);
  return (chat: Chat) => {
    void Promise.all([isAtWork(chat), workFolderToMention(chat.id)]).then(
      ([atWork, workFolder]) => {
        if (atWork || workFolder !== undefined) {
          ask({ chat, isAtWork: atWork, workFolder });
        } else {
          void deleteChat(queryClient, chat);
        }
      },
    );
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

/** The chat's work folder where the person was handed a file from it that is nowhere else; none too where that takes long to say. */
function workFolderToMention(id: ChatId) {
  return Promise.race([
    rpcClient.workspace.chats.workFoldersWithOnlyCopies
      .call({ ids: [id] })
      .then(
        ([folder]) => folder,
        () => {
          // Not worth holding up the delete to say.
          return undefined;
        },
      ),
    sleep(WORK_FOLDER_WAIT_MS).then(() => undefined),
  ]);
}

/** Whether the chat's turn or one of its tasks' is running, as the chat list has it. */
export function isTurnRunning(chat: Pick<Chat, "status" | "working">) {
  return chat.working || chat.status === "working";
}

export async function deleteChat(queryClient: QueryClient, chat: ChatToDelete) {
  const tasks = await Promise.race([
    rpcClient.workspace.chats.tasks.call({ id: chat.id }).then(
      (each) => each.length,
      () => 0,
    ),
    sleep(COUNT_WAIT_MS).then(() => 0),
  ]);
  // Deleted already, by a second press or another window.
  if (isKnownDeleted(chat.id)) {
    return;
  }
  const deleting = deleteChats(queryClient, [chat]);
  const toastId = deleting.offerUndo("Deleted the chat", {
    about: aboutChat(chat.title, tasks),
  });
  const { error } = await deleting.answered;
  if (error !== undefined) {
    toast.dismiss(toastId);
    toast.error("Couldn’t delete the chat", {
      action: {
        label: "Try again",
        onClick: () => {
          void deleteChat(queryClient, chat);
        },
      },
      cause: error,
      line: chat.title,
    });
  }
}

/** What came of a delete: the chats that would not go, back in the lists, with why. */
interface Answer {
  error?: unknown;
  failed: readonly ChatToDelete[];
  /** The Undo the workspace holds for the ones that went; none where none did. */
  offer?: string | undefined;
}

/**
 * Deletes chats together, with one Undo for all of them. Their rows and tabs
 * go now, and those of one that could not be deleted come back as the answer
 * does.
 */
export function deleteChats(
  queryClient: QueryClient,
  chats: readonly ChatToDelete[],
) {
  const paintings = new Map(
    chats.map(({ id }) => [id, paintChatRow(queryClient, id, "gone")]),
  );
  chatsLeft(chats.map(({ id }) => id));
  const back = (failed: readonly ChatToDelete[]) => {
    for (const { id } of failed) {
      paintings.get(id)?.failed();
    }
    chatsCameBack(failed.map(({ id }) => id));
  };
  const ask = async (): Promise<Answer> => {
    if (chats.length === 0) {
      return { failed: [] };
    }
    try {
      const { deleted, listed, offer } = await throughRuns(() =>
        rpcClient.workspace.chats.delete.call({
          ids: chats.map(({ id }) => id),
        }),
      );
      for (const id of deleted) {
        paintings.get(id)?.landed(listed);
      }
      const failed = chats.filter(({ id }) => !deleted.includes(id));
      back(failed);
      return {
        ...(failed.length > 0 && {
          error: new Error("A chat could not be deleted"),
        }),
        failed,
        offer,
      };
    } catch (error) {
      back(chats);
      return { error, failed: chats };
    }
  };
  const answered = ask();

  /**
   * Raises the toast that says so, with the one Undo there is. The workspace
   * keeps the chats while the toast is up and removes them once it goes, however it
   * goes, and has it taken down when it has been up too long (`undoOffer`),
   * so an Undo on screen always works, one the workspace's process ended
   * under too. Answers the toast's id.
   */
  const offerUndo = (
    message: string,
    {
      about,
      undoToo,
    }: {
      about: Pick<ToastOptions, "description" | "lead" | "line">;
      /** What else the Undo brings back. */
      undoToo?: () => void;
    },
  ) => {
    const standing = whileUp(
      answered,
      chats.map(({ id }) => id),
    );
    const toastId = toast(message, {
      ...about,
      action: {
        label: UNDO_LABEL,
        onClick: () => {
          undoToo?.();
          void answered.then(({ offer }) =>
            offer === undefined
              ? undefined
              : restoreChats(offer, chats, standing),
          );
        },
      },
      onAutoClose: standing.end,
      onDismiss: standing.end,
    });
    void standing.over.then(() => {
      toast.dismiss(toastId);
    });
    return toastId;
  };
  return { answered, offerUndo };
}

/**
 * Holds the workspace's Undo open until `end`, and settles `over` once it no longer
 * stands: a minute has gone by, or every chat came back another way. The
 * read goes on in the next run of the workspace's process where one ends
 * under it, which keeps the chats for it. One with nothing to undo stands
 * until `end`.
 */
function whileUp(
  answered: Promise<Pick<Answer, "offer">>,
  chats: readonly ChatId[],
) {
  const holding = new AbortController();
  let isHeld = false;
  let hasEnded = false;
  const over = answered.then(async ({ offer }) => {
    if (offer === undefined) {
      return new Promise<void>(() => undefined);
    }
    isHeld = true;
    try {
      // A run that ends before it answers is not followed as a stream is.
      const stands = await throughRuns(() =>
        rpcClient.workspace.chats.live.undoOffer.call(
          { chats: [...chats], offer },
          { signal: holding.signal },
        ),
      );
      for await (const _ of stands) {
        // Ended before the delete was answered. The workspace has heard of it by
        // now, where an offer no one ever held stands its whole minute.
        if (hasEnded) {
          holding.abort();
        }
      }
    } catch {
      // Ended here, or no run of the workspace follows the one that held it.
    }
  });
  return {
    end: () => {
      hasEnded = true;
      if (isHeld) {
        holding.abort();
      }
    },
    over,
  };
}

/** Restores the chats an Undo is for, saying which could not be, with another try for as long as the workspace keeps them. */
async function restoreChats(
  offer: string,
  chats: readonly ChatToDelete[],
  standing: ReturnType<typeof whileUp>,
) {
  let failed: readonly ChatToDelete[] = chats;
  let cause: unknown;
  try {
    const undone = await throughRuns(() =>
      rpcClient.workspace.chats.undoDelete.call({
        chats: chats.map(({ id }) => id),
        offer,
      }),
    );
    failed = chats.filter(({ id }) => undone.failed.includes(id));
    chatsCameBack(
      chats.flatMap(({ id }) => (undone.failed.includes(id) ? [] : [id])),
    );
  } catch (error) {
    cause = error;
  }
  if (failed.length === 0) {
    standing.end();
    return;
  }
  const couldNot =
    failed.length === 1
      ? "Couldn’t restore the chat"
      : `Couldn’t restore ${failed.length.toLocaleString(displayLocale)} chats`;
  const line = firstAndMore(failed.map(({ title }) => title));
  if (cause !== undefined) {
    standing.end();
    toast.error(couldNot, { cause, line });
    return;
  }
  const toastId = toast.error(couldNot, {
    action: {
      label: "Try again",
      onClick: () => {
        void restoreChats(offer, failed, standing);
      },
    },
    line,
    onAutoClose: standing.end,
    onDismiss: standing.end,
  });
  void standing.over.then(() => {
    toast.dismiss(toastId);
  });
}

/**
 * Makes a delete, its Undo or the holding of one again on the next run of the
 * workspace's process where the one it reached ended under it, which may have
 * done it before it could answer. Each finds what is done already and does the
 * rest.
 */
async function throughRuns<T>(call: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof LinkClosedError)) {
        throw error;
      }
    }
  }
}

/**
 * Removes a chat with nothing in it, for good and with nothing said: its row
 * goes now. Throws where it could not be, the row back in the list.
 */
export async function discardChat(queryClient: QueryClient, id: ChatId) {
  const painting = paintChatRow(queryClient, id, "gone");
  try {
    painting.landed(await rpcClient.workspace.chats.discard.call({ id }));
  } catch (error) {
    painting.failed();
    throw error;
  }
}
