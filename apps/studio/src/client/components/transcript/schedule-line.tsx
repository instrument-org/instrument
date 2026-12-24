import { displayLocale } from "@/client/lib/display-locale";
import { featuresAtom } from "@/client/atoms/features";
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
import { waitingCaption } from "@/client/lib/schedule-times";
import { rpcClient } from "@/client/rpc/client";
import { clockTime, dayWords } from "@/shared/run-time-words";
import {
  type ChatId,
  nextRunTimes,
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
import { useAtomValue, useSetAtom } from "jotai";

import { ScheduleBubble } from "../schedule-bubble";
import { MessageScrollerItem } from "../ui/message-scroller";
import { chatListOptions } from "../window/chat-list-query";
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
    rpcClient.workspace.chats.scheduleComputer.queryOptions({
      input: device === undefined ? skipToken : { device },
    }),
  );
  return data?.here === false ? data.name : undefined;
}

/**
 * The chat's next run once nothing runs, waiting at its end the way a
 * message set to send later does: its bubble dashed, named for that run,
 * with when it sends over it, or Paused with Resume beside it. Nothing once
 * the schedule has no run left, since its last run's bubble shows it ran, nor
 * where none will come: the chat archived, or scheduled chats off. Pressing it
 * opens the schedule in words, the next run times with Skip, then Run Now
 * (only on the computer that runs it), Pause or Resume, Change Schedule…
 * and Stop Scheduling.
 */
export function ScheduleLine({ chatId }: { chatId: ChatId }) {
  const isOn = useAtomValue(featuresAtom).scheduled_chats;
  const { data: schedule } = useQuery({
    ...chatListOptions(),
    select: (list) =>
      list.find((chat) => chat.id === chatId && !chat.archived)?.schedule,
  });
  const now = useNow(CLOCK_MS);
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  const runNow = useMutation(rpcClient.schedules.runNow.mutationOptions());
  const putInBox = useSetAtom(appendToPromptAtom);
  const computer = useOtherComputer(schedule?.runsOn);
  const runs = schedule ? nextRunTimes(schedule.rule, now, RUNS_LISTED) : [];
  const next = runs[0];
  if (!isOn || !schedule || next === undefined) {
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
            {computer === undefined && (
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
