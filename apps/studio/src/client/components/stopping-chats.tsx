import { ScheduledChatsList } from "@/client/components/scheduled-chats-list";
import { AlertDialogBody } from "@/client/components/ui/alert-dialog";
import {
  type ScheduledChat,
  stoppedWithout,
  useModelsHere,
  useScheduledChatsHere,
} from "@/client/hooks/use-scheduled-chats-here";
import { displayLocale } from "@/client/lib/display-locale";
import { type ModelsHere } from "@/client/lib/model-status";
import { useState } from "react";

interface Stopping {
  chats: readonly ScheduledChat[];
  here: ModelsHere;
}

/**
 * The scheduled chats that would stop running once a connection is signed
 * out of or removed, for the dialog that asks. Closed, it goes on answering
 * what the dialog last showed, so a yes doesn't empty it on its way out.
 */
export function useStoppingChats(
  connectionId: string | undefined,
  isOpen: boolean,
): Stopping {
  const here = useModelsHere();
  const chats = useScheduledChatsHere();
  const now: Stopping = {
    chats:
      connectionId === undefined
        ? []
        : stoppedWithout(connectionId, chats, here),
    here,
  };
  const ids = now.chats.map(({ chat }) => chat.id).join();
  const [shown, setShown] = useState({ ids, stopping: now });
  if (isOpen && shown.ids !== ids) {
    setShown({ ids, stopping: now });
  }
  return isOpen ? now : shown.stopping;
}

/** "2 scheduled chats will stop running", for a dialog to say what brings them back after. */
export function stoppingChatsClause(count: number) {
  return `${count === 1 ? "1 scheduled chat" : `${count.toLocaleString(displayLocale)} scheduled chats`} will stop running`;
}

/** Those chats under a dialog's words, each with the model it would lose; nothing where none would stop. */
export function StoppingChats({
  stopping: { chats, here },
}: {
  stopping: ReturnType<typeof useStoppingChats>;
}) {
  return chats.length === 0 ? null : (
    <AlertDialogBody>
      <ScheduledChatsList chats={chats} here={here} />
    </AlertDialogBody>
  );
}
