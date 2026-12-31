import { useNow } from "@/client/hooks/use-now";
import { comingRuns } from "@/client/lib/schedule-times";
import { toast } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId, type Schedule } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";

/** How often the scheduled chats read the clock again, so "Tomorrow" moves on. */
const CLOCK_MS = 60_000;

/** A chat whose schedule has a run left, with the next one. */
export interface ScheduledChat {
  chat: Chat;
  /** Whether no run comes after the next. */
  isLast: boolean;
  next: number;
  schedule: Schedule;
}

/** The chats whose schedule has a run left, soonest first and the paused ones last. */
export function useScheduledChats(): {
  now: number;
  scheduled: ScheduledChat[];
} {
  const { data } = useQuery({
    ...chatListOptions(),
    select: (list) => list.filter((chat) => chat.schedule && !chat.archived),
  });
  const now = useNow(CLOCK_MS);
  const scheduled = (data ?? [])
    .flatMap((chat) => {
      const { schedule } = chat;
      if (!schedule) {
        return [];
      }
      const runs = comingRuns(schedule.rule, now, 2);
      const [next] = runs;
      return next === undefined
        ? []
        : [{ chat, isLast: runs.length === 1, next, schedule }];
    })
    .sort(
      (a, b) =>
        Number(a.schedule.paused) - Number(b.schedule.paused) ||
        a.next - b.next,
    );
  return { now, scheduled };
}

/**
 * Moves chats' schedules to one of the person's computers, this one unless
 * `to` names another, and says so with an Undo that moves each back to the
 * computer it ran on.
 */
export function useMoveSchedules(): (
  chatIds: readonly ChatId[],
  to?: { device: Schedule["runsOn"]; name: string },
) => void {
  const { mutateAsync: change } = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  return (chatIds, to) => {
    void Promise.all(
      chatIds.map(async (id) => {
        const { before } = await change({
          change: { kind: "move", ...(to && { to: to.device }) },
          id,
        });
        return before ? [{ from: before.runsOn, id }] : [];
      }),
    ).then(
      (moves) => {
        const moved = moves.flat();
        if (moved.length === 0) {
          return;
        }
        toast(
          `${moved.length === 1 ? "Schedule" : `${moved.length.toString()} schedules`} moved to ${to?.name ?? "this computer"}`,
          {
            action: {
              label: UNDO_LABEL,
              onClick: () => {
                for (const { from, id } of moved) {
                  void change({ change: { kind: "move", to: from }, id });
                }
              },
            },
          },
        );
      },
      (error: unknown) => {
        toast.error("Couldn’t move the schedule", { cause: error });
      },
    );
  };
}
