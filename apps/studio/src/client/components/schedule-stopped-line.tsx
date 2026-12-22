import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";

import { type ChangesCard } from "./project-changes-card";
import { chatListOptions } from "./window/chat-list-query";

/**
 * The person's Stop Scheduling, kept in the chat as a centered line like a
 * turn's time: "Schedule stopped", with Undo while it is the chat's last
 * turn and the chat has no schedule since. Undone, it goes, since the
 * schedule is back as it was.
 */
export function ScheduleStoppedLine({
  card,
  chatId,
  data,
  isLast,
}: {
  card?: ChangesCard;
  chatId: ChatId;
  data: SessionMessageDataPart.ChatChangesDataPart;
  isLast: boolean;
}) {
  const { data: hasSchedule = false } = useQuery({
    ...chatListOptions(),
    select: (list) =>
      list.find((chat) => chat.id === chatId)?.schedule !== undefined,
  });
  const undo = useMutation(
    rpcClient.workspace.chats.undoChanges.mutationOptions(),
  );
  if (data.undone || undo.data?.undone) {
    return null;
  }
  const canUndo = isLast && !hasSchedule && !undo.isPending;
  return (
    <div className="flex justify-center py-1">
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <span>Schedule stopped</span>
        {canUndo && (
          <button
            className="font-medium text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
            onClick={() => {
              undo.mutate({ ...(card && { card }), changes: data.changes });
            }}
            type="button"
          >
            Undo
          </button>
        )}
      </span>
    </div>
  );
}
