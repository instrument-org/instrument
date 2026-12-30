import { rpcClient } from "@/client/rpc/client";
import { type StoreId, type ChatId } from "@instrument-org/workspace/client";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

/** One entry of what a task has running, as the list route reports it. */
export interface RunningBackgroundProcess {
  command: string;
  /** The agent's own label for the call that started it, when it wrote one. */
  explanation?: string;
  id: string;
  /** The session that started it: the chat's own, or one of its tasks'. */
  sessionId: StoreId.Session;
  startedAt: Date;
}

/**
 * The process a promoted `bash` call handed back, while it is still running.
 *
 * Read live rather than from the tool part, which was written the moment the
 * call yielded and says `processId` forever. A card built on that alone would
 * still be claiming a dev server was up the next morning, when the registry it
 * belonged to died with the app.
 *
 * The record rather than a boolean, because a card that knows a command is
 * still going wants to say for how long, and `startedAt` is the registry's to
 * report: the tool part records when the call returned, which is a few seconds
 * after the command actually began.
 */
export function useRunningBackgroundProcess({
  processId,
  sessionId,
  chatId,
}: {
  processId: string | undefined;
  /** The session whose call it is: a chat's tasks run in its record. */
  sessionId?: StoreId.Session;
  chatId: ChatId;
}): RunningBackgroundProcess | undefined {
  const processes = useTaskBackgroundProcesses(chatId, sessionId);
  if (processId === undefined) {
    return undefined;
  }
  return processes.find((process) => process.id === processId);
}

/**
 * What this task still has running, kept current.
 *
 * Shared by what still runs (the line at the chat's end and the head's badge)
 * and by the transcript, which need the same answer for different reasons:
 * the first is asking which commands to list, and a
 * promoted `bash` row is asking whether it is still the live thing it was when
 * the call returned. Both read one query key, so a transcript full of promoted
 * calls costs a single request however many rows ask.
 *
 * The subscription is the reason this is a hook rather than a call: the registry
 * lives in the main process, nothing about a running process reaches the store,
 * and only `backgroundProcesses.changed` says when the set moved.
 */
export function useTaskBackgroundProcesses(
  /** None is read without one. */
  chatId: ChatId | undefined,
  /** One session's of the record alone: the chat's own, or a task's. */
  sessionId?: StoreId.Session,
) {
  const queryClient = useQueryClient();

  const { data: processes } = useQuery(
    rpcClient.workspace.chats.backgroundProcesses.list.queryOptions({
      input:
        chatId === undefined
          ? skipToken
          : { id: chatId, ...(sessionId ? { sessionId } : {}) },
    }),
  );

  // A revision counter, not the list: the popover is usually closed, and what
  // changes is whether anything is running at all. Each event is read as its
  // own object, not by its revision: the stream called again on the host's
  // next run, whose processes all ended with the last, opens at revision 0,
  // which can be the revision it was at.
  const { data: changed } = useQuery(
    rpcClient.workspace.chats.backgroundProcesses.events.changed.experimental_liveOptions(
      {
        input: chatId === undefined ? skipToken : { id: chatId },
        structuralSharing: false,
      },
    ),
  );
  useEffect(() => {
    if (changed === undefined) {
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: rpcClient.workspace.chats.backgroundProcesses.list.key(),
    });
  }, [changed, queryClient]);

  return processes ?? [];
}
