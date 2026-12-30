import { displayLocale } from "@/client/lib/display-locale";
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
import { useNow } from "@/client/hooks/use-now";
import {
  comingRuns,
  hasRunLeft,
  missedCaption,
  missedElsewhereCaption,
  waitingCaption,
} from "@/client/lib/schedule-times";
import { toast } from "@/client/lib/toast";
import { UNDO_LABEL } from "@/client/lib/undo-toast";
import { rpcClient } from "@/client/rpc/client";
import { clockTime, dayWords } from "@/shared/run-time-words";
import {
  type ChatId,
  runTitle,
  scheduleWords,
} from "@instrument-org/workspace/client";
import { APP_NAME } from "@instrument-org/shared";
import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useSetAtom } from "jotai";

import { ScheduleBubble } from "../schedule-bubble";
import { MessageScrollerItem } from "../ui/message-scroller";
import { chatListOptions } from "../window/chat-list-query";
import { unfinishedRunsOptions } from "../window/unfinished-runs-query";
import { gapBetween, TURN_GAP } from "./row-gaps";

/** How many coming run times the menu lists. */
const RUNS_LISTED = 3;

/** How often the bubble reads the clock again, so "next" moves on. */
const CLOCK_MS = 30_000;

/**
 * The computer a schedule runs on, by name, when it is another one: nothing
 * on its own computer, or before the answer comes.
 */
function useOtherComputer(device: string | undefined): string | undefined {
  const { data } = useQuery(
    rpcClient.workspace.chats.computer.queryOptions({
      input: device === undefined ? skipToken : { device },
    }),
  );
  return data?.here === false ? data.name : undefined;
}

/**
 * Moves the chat's schedule to this computer, and says so with an Undo that
 * moves it back to the computer it ran on.
 */
function useMoveHere(chatId: ChatId): () => void {
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  return () => {
    change.mutate(
      { change: { kind: "move" }, id: chatId },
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
                  id: chatId,
                });
              },
            },
          });
        },
      },
    );
  };
}

/**
 * What waits at a scheduled chat's end once nothing runs: the runs it missed
 * while the app was closed or its other computer let pass, then its next one.
 */
export function ScheduleLine({ chatId }: { chatId: ChatId }) {
  return (
    <>
      <MissedRunsLine chatId={chatId} />
      <MissedElsewhereLine chatId={chatId} />
      <NextRun chatId={chatId} />
    </>
  );
}

/**
 * The runs missed while the app was closed, in one line however many there
 * were, with Run Now until its run waits to start. Gone once the chat runs.
 * A schedule whose only run was missed has this and no next run.
 */
function MissedRunsLine({ chatId }: { chatId: ChatId }) {
  const { data: missed } = useQuery({
    ...unfinishedRunsOptions(),
    select: (runs) =>
      runs.find((run) => run.chatId === chatId && run.reason === "appClosed"),
  });
  const now = useNow(CLOCK_MS);
  const run = useMutation(
    rpcClient.workspace.chats.runMissed.mutationOptions(),
  );
  if (!missed || missed.progress === "running") {
    return null;
  }
  return (
    <MessageScrollerItem
      className="flex items-center justify-center gap-2 py-1 text-xs text-muted-foreground"
      style={{ marginTop: gapBetween("foot", "line") - TURN_GAP }}
    >
      <span>{missedCaption(missed, now)}</span>
      {missed.progress === undefined && (
        <Button
          onClick={() => {
            run.mutate({ ids: [chatId] });
          }}
          variant="inline-link"
        >
          Run Now
        </Button>
      )}
    </MessageScrollerItem>
  );
}

/** The chat's schedule, unless the chat is archived, which runs nothing. */
function useSchedule(chatId: ChatId) {
  const { data } = useQuery({
    ...chatListOptions(),
    select: (list) =>
      list.find((chat) => chat.id === chatId && !chat.archived)?.schedule,
  });
  return data;
}

/**
 * How many runs the other computer the chat's schedule runs on missed, with
 * Move here beside it, or Run Once on This Computer where none is left to
 * move. Gone once the chat runs.
 */
function MissedElsewhereLine({ chatId }: { chatId: ChatId }) {
  const schedule = useSchedule(chatId);
  const computer = useOtherComputer(schedule?.runsOn);
  const { data: missed = 0 } = useQuery({
    ...unfinishedRunsOptions(),
    select: (runs) =>
      runs.find(
        (run) =>
          run.chatId === chatId &&
          run.reason === "otherComputer" &&
          run.progress === undefined,
      )?.missed,
  });
  const now = useNow(CLOCK_MS);
  const move = useMoveHere(chatId);
  const runNow = useMutation(
    rpcClient.workspace.chats.runScheduleNow.mutationOptions(),
  );
  if (!schedule || computer === undefined || missed === 0) {
    return null;
  }
  return (
    <MessageScrollerItem
      className="flex items-center justify-center gap-2 py-1 text-xs text-muted-foreground"
      style={{ marginTop: gapBetween("foot", "line") - TURN_GAP }}
    >
      <span>{missedElsewhereCaption(computer, missed)}</span>
      {hasRunLeft(schedule, now) ? (
        <Button onClick={move} variant="inline-link">
          Move here
        </Button>
      ) : (
        <Button
          onClick={() => {
            runNow.mutate({ id: chatId });
          }}
          variant="inline-link"
        >
          Run Once on This Computer
        </Button>
      )}
    </MessageScrollerItem>
  );
}

/**
 * The chat's next run once nothing runs, waiting at its end the way a
 * message set to send later does: its bubble dashed, named for that run,
 * with when it sends over it, or Paused with Resume beside it. Nothing once
 * the schedule has no run left, since its last run's bubble shows it ran, nor
 * where none will come: the chat archived. Pressing it
 * opens the schedule in words, the next run times with Skip, then Run Now
 * (Run Once on This Computer and Move to This Computer where another computer
 * runs it), Pause or Resume, Change Schedule… and Stop Scheduling.
 */
function NextRun({ chatId }: { chatId: ChatId }) {
  const schedule = useSchedule(chatId);
  const now = useNow(CLOCK_MS);
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  const runNow = useMutation(
    rpcClient.workspace.chats.runScheduleNow.mutationOptions(),
  );
  const move = useMoveHere(chatId);
  const putInBox = useSetAtom(appendToPromptAtom);
  const computer = useOtherComputer(schedule?.runsOn);
  const runs = schedule ? comingRuns(schedule.rule, now, RUNS_LISTED) : [];
  const next = runs[0];
  if (!schedule || next === undefined) {
    return null;
  }
  const caption = waitingCaption({
    ...(computer !== undefined && { computer }),
    isLast: runs.length === 1,
    next,
    now,
    paused: schedule.paused,
  });
  const name = runTitle(schedule.rule, next) ?? schedule.name;
  return (
    <MessageScrollerItem
      className="flex flex-col items-end gap-1"
      // It belongs to the reply it waits under, so it stands as close as
      // anything else under that reply's footer.
      style={{ marginTop: gapBetween("foot", "line") - TURN_GAP }}
    >
      <div className="pr-1 text-xs text-faint-foreground">{caption}</div>
      <div className="flex max-w-full items-center justify-end gap-2">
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
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <ScheduleBubble
              className="max-w-120"
              faded={schedule.paused}
              look="waiting"
              name={name}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuLabel className="flex flex-col font-normal">
              <span className="truncate text-sm font-medium">
                {schedule.name}
              </span>
              <span className="text-xs text-muted-foreground">
                {scheduleWords(schedule.rule, displayLocale, {
                  at: next,
                  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                })}
                {computer !== undefined && ` on ${computer}`}
              </span>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {!schedule.paused && (
              <>
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  Coming up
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
                    <span className="w-24 shrink-0">
                      {dayWords(at, now, displayLocale)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {runTitle(schedule.rule, at)}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums group-data-highlighted/run:hidden">
                      {clockTime(at, displayLocale)}
                    </span>
                    <span className="hidden shrink-0 text-xs font-medium group-data-highlighted/run:inline">
                      Skip
                    </span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem
              onSelect={() => {
                runNow.mutate({ id: chatId });
              }}
            >
              {computer === undefined ? "Run Now" : "Run Once on This Computer"}
            </DropdownMenuItem>
            {computer !== undefined && (
              <>
                <DropdownMenuItem onSelect={move}>
                  Move to This Computer
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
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
                change.mutate({ change: { kind: "stop" }, id: chatId });
              }}
              variant="destructive"
            >
              Stop Scheduling
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {computer === undefined && !schedule.paused && <OpenAtLoginOffer />}
    </MessageScrollerItem>
  );
}

/**
 * Under a schedule that runs on this computer, while the app doesn't open at
 * login: an offer to have it, since a schedule runs only while the app runs.
 * Shown until the person answers it once, either way.
 */
function OpenAtLoginOffer() {
  const queryClient = useQueryClient();
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  const openAtLogin = useQuery(
    rpcClient.preferences.openAtLogin.queryOptions(),
  );
  const answer = useMutation(
    rpcClient.preferences.setOpenAtLoginOffered.mutationOptions(),
  );
  const setOpenAtLogin = useMutation(
    rpcClient.preferences.setOpenAtLogin.mutationOptions({
      onSuccess: (opens) => {
        queryClient.setQueryData(
          rpcClient.preferences.openAtLogin.queryKey(),
          opens,
        );
      },
    }),
  );
  if (
    preferences === undefined ||
    preferences.openAtLoginOffered ||
    openAtLogin.data !== false
  ) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-2 pr-1 text-xs text-muted-foreground">
      <span>Scheduled chats run only while {APP_NAME} is running.</span>
      <Button
        disabled={setOpenAtLogin.isPending}
        onClick={() => {
          setOpenAtLogin.mutate({ enabled: true });
          answer.mutate(undefined);
        }}
        variant="inline-link"
      >
        Open at login
      </Button>
      <Button
        onClick={() => {
          answer.mutate(undefined);
        }}
        variant="inline-link"
      >
        Not now
      </Button>
    </div>
  );
}
