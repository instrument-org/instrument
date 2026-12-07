import { appendToPromptAtom } from "@/client/atoms/prompt-value";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { rpcClient } from "@/client/rpc/client";
import {
  type ChatId,
  lastRunTime,
  nextRunTimes,
  runsOften,
  type Schedule,
} from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { type ReactNode, useEffect, useState } from "react";

import { MessageScrollerItem } from "../ui/message-scroller";
import { chatListOptions } from "../window/chat-list-query";
import { ROW_GAP, TURN_GAP } from "./card-motion";

/** How many coming run times the line's menu lists. */
const RUNS_LISTED = 4;

/** How often the line reads the clock again, so "next" moves on. */
const CLOCK_MS = 30_000;

/**
 * A run time as the line and its menu say it: "today at 8:00 AM",
 * "tomorrow at 8:00 AM", else "Thu, Dec 17 at 8:00 AM", in this computer's
 * own time.
 */
export function runTimeWords(at: number, now: number): string {
  const time = new Date(at).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  const day = (ms: number) => new Date(ms).toDateString();
  if (day(at) === day(now)) {
    return `today at ${time}`;
  }
  if (day(at) === day(now + 24 * 60 * 60 * 1000)) {
    return `tomorrow at ${time}`;
  }
  const date = new Date(at).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    weekday: "short",
    ...(new Date(at).getFullYear() === new Date(now).getFullYear()
      ? {}
      : { year: "numeric" }),
  });
  return `${date} at ${time}`;
}

function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, CLOCK_MS);
    return () => {
      clearInterval(timer);
    };
  }, []);
  return now;
}

/**
 * The chat's schedule as one line at its end once nothing runs: the clock,
 * the schedule's name and its next run, or Paused with Resume. Its menu
 * lists the next run times, each with Skip, then Run Now, Pause or Resume,
 * Change Schedule… and Stop Scheduling. Stopped, the line says so with
 * Undo until the person sends again (`turn` moves on).
 */
export function ScheduleLine({
  chatId,
  turn,
}: {
  chatId: ChatId;
  /** The chat's last turn, by its id: a new one ends the stopped note. */
  turn: string | undefined;
}) {
  const { data: schedule } = useQuery({
    ...chatListOptions(),
    select: (list) => list.find((chat) => chat.id === chatId)?.schedule,
  });
  const now = useNow();
  const [stopped, setStopped] = useState<{
    schedule: Schedule;
    turn: string | undefined;
  }>();
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  const runNow = useMutation(rpcClient.schedules.runNow.mutationOptions());
  const putInBox = useSetAtom(appendToPromptAtom);
  const { data: computer } = useQuery(
    rpcClient.workspace.chats.scheduleComputer.queryOptions({
      input: schedule ? { device: schedule.runsOn } : skipToken,
    }),
  );
  // Only the schedule's own computer starts a run: elsewhere Run Now would
  // start nothing. A change to the setting reaches it there.
  const runsHere = computer?.here !== false;
  if (!schedule) {
    if (!stopped || stopped.turn !== turn) {
      return null;
    }
    return (
      <EndRow>
        <div className="flex h-7 items-center gap-2 text-[13px] text-muted-foreground">
          <span className="grid size-5 place-items-center">
            <ClockIcon className="size-4 text-foreground/65" />
          </span>
          Stopped scheduling this chat
          <Button
            onClick={() => {
              change.mutate({
                change: { kind: "restore", schedule: stopped.schedule },
                id: chatId,
              });
              setStopped(undefined);
            }}
            size="xs"
            variant="outline"
          >
            Undo
          </Button>
        </div>
      </EndRow>
    );
  }
  const runs = nextRunTimes(schedule.rule, now, RUNS_LISTED);
  const next = runs[0];
  // A schedule that runs more than hourly has to end, and says when.
  const last = runsOften(schedule.rule, now)
    ? lastRunTime(schedule.rule, now)
    : undefined;
  const said = schedule.paused
    ? "Paused"
    : next === undefined
      ? "no runs left"
      : `next ${runTimeWords(next, now)}${last === undefined ? "" : ` · ends ${runTimeWords(last, now)}`}`;
  return (
    <EndRow>
      <div className="flex h-7 items-center gap-3 text-[13px]">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="group -ml-1.5 flex h-7 min-w-0 items-center gap-2 rounded-lg pr-2 pl-1.5 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted/60"
              type="button"
            >
              <span className="grid size-5 shrink-0 place-items-center">
                <ClockIcon className="size-4 text-foreground/65" />
              </span>
              <span className="truncate text-foreground">{schedule.name}</span>
              <span className="shrink-0 text-muted-foreground">
                · {said}
                {!runsHere &&
                  ` · runs on ${computer?.name ?? "another computer"}`}
              </span>
              <CaretDownIcon className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-data-[state=open]:opacity-100" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72">
            {runs.length > 0 && !schedule.paused && (
              <>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Upcoming runs
                </DropdownMenuLabel>
                {runs.map((at) => (
                  <DropdownMenuItem
                    className="group/run"
                    key={at}
                    onSelect={() => {
                      change.mutate({
                        change: { at, kind: "skip" },
                        id: chatId,
                      });
                    }}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {runTimeWords(at, now).replace(/^./, (first) =>
                        first.toUpperCase(),
                      )}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground opacity-0 group-focus/run:opacity-100 group-data-highlighted/run:opacity-100">
                      Skip
                    </span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            {runsHere && (
              <DropdownMenuItem
                onSelect={() => {
                  runNow.mutate({ id: chatId });
                }}
              >
                Run Now
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => {
                change.mutate({
                  change: { kind: schedule.paused ? "resume" : "pause" },
                  id: chatId,
                });
              }}
            >
              {schedule.paused ? "Resume" : "Pause"}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                putInBox({
                  key: { chatId, scope: "chat" },
                  update: "Change the schedule:",
                });
              }}
            >
              Change Schedule…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                setStopped({ schedule, turn });
                change.mutate({ change: { kind: "stop" }, id: chatId });
              }}
              variant="destructive"
            >
              Stop Scheduling
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {schedule.paused && (
          <Button
            onClick={() => {
              change.mutate({ change: { kind: "resume" }, id: chatId });
            }}
            size="xs"
            variant="outline"
          >
            Resume
          </Button>
        )}
      </div>
    </EndRow>
  );
}

/** A row at the chat's end, set off from the reply as the running line is. */
function EndRow({ children }: { children: ReactNode }) {
  return (
    <MessageScrollerItem
      className="flex flex-col"
      style={{ marginTop: ROW_GAP - TURN_GAP }}
    >
      {children}
    </MessageScrollerItem>
  );
}
