import { useNow } from "@/client/hooks/use-now";
import { comingRuns } from "@/client/lib/schedule-times";
import { toast } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { rpcClient } from "@/client/rpc/client";
import { type ChatId, type Schedule } from "@instrument-org/workspace/client";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";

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

/** The name of the computer each of these schedules runs on, where it is another one; nothing before the answer comes. */
export function useOtherComputers(
  schedules: readonly Schedule[],
): (schedule: Schedule) => string | undefined {
  const devices = [...new Set(schedules.map(({ runsOn }) => runsOn))];
  const computers = useQueries({
    queries: devices.map((device) =>
      rpcClient.workspace.chats.computer.queryOptions({ input: { device } }),
    ),
  });
  return ({ runsOn }) => {
    const computer = computers[devices.indexOf(runsOn)]?.data;
    return computer?.here === false ? computer.name : undefined;
  };
}

/**
 * Moves a chat's schedule to this computer, and says so with an Undo that
 * moves it back to the computer it ran on.
 */
export function useMoveScheduleHere(): (chatId: ChatId) => void {
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  return (id) => {
    change.mutate(
      { change: { kind: "move" }, id },
      {
        onSuccess: ({ before }) => {
          if (before === null) {
            return;
          }
          toast("Schedule moved to this computer", {
            action: {
              label: UNDO_LABEL,
              onClick: () => {
                change.mutate({
                  change: { kind: "move", to: before.runsOn },
                  id,
                });
              },
            },
          });
        },
      },
    );
  };
}
