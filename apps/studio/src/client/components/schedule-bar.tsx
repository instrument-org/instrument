import { awayLine } from "@/shared/computer-away";
import { openBuiltInPage } from "@/client/atoms/page-requests";
import { startMessageInPromptAtom } from "@/client/atoms/prompt-value";
import { scheduleInstructionsModalAtom } from "@/client/atoms/schedule-instructions-modal";
import { useNow } from "@/client/hooks/use-now";
import { displayLocale } from "@/client/lib/display-locale";
import {
  comingRuns,
  missedElsewhereCaption,
  missedTitle,
  skipLabel,
  startedLine,
  stoppedTitle,
  waitingCaption,
} from "@/client/lib/schedule-times";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { SCREENS } from "@/shared/instrument-screens";
import {
  type ChatId,
  isUpdateMemoriesChat,
  opensTurn,
  runTitle,
  type Schedule,
  scheduleWords,
  startsScheduledRun,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { APP_NAME } from "@instrument-org/shared";
import { type Icon } from "@phosphor-icons/react";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { DesktopIcon } from "@phosphor-icons/react/Desktop";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { PauseIcon } from "@phosphor-icons/react/Pause";
import { PauseCircleIcon } from "@phosphor-icons/react/PauseCircle";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { PlayCircleIcon } from "@phosphor-icons/react/PlayCircle";
import { SkipForwardIcon } from "@phosphor-icons/react/SkipForward";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { type ComponentProps } from "react";

import { ChatBox } from "./chat-box";
import { ComposerDock } from "./composer-dock";
import { IconWithDot } from "./icons/icon-with-dot";
import { useAsks } from "./permission-asks";
import { DeviceIcon } from "./settings/computers-section";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Spinner } from "./ui/spinner";
import { chatListOptions } from "./window/chat-list-query";
import {
  type ScheduleComputer,
  useRunsOnChoices,
  useScheduleComputers,
} from "./window/schedule-computers";
import { useMoveSchedules } from "./window/scheduled-chats";
import { unfinishedRunsOptions } from "./window/unfinished-runs-query";

/** How often the bar reads the clock again, so its next run moves on. */
const CLOCK_MS = 30_000;

/** Said once a run is asked for, while others the person asked for go first. */
const WAITING_TO_RUN = "Waiting to run";

/** What the bar over a scheduled chat's reply box shows. */
interface ScheduleBarState {
  /** The computer the schedule runs on, where the person has more than this one. */
  computer?: ScheduleComputer;
  /** What the schedule is doing, which the buttons go by. */
  id: "cutOff" | "missed" | "missedElsewhere" | "next" | "paused" | "running";
  /** Whether the run asked for in place of the one that didn't finish waits to start. */
  isStarting?: boolean;
  /** Whether the line says why the next run won't happen as things stand. */
  isWarning?: boolean;
  line: string;
  /** The next run time, in epoch ms, where the schedule has a run left. */
  next?: number;
  /** The device it runs on. */
  runsOn: Schedule["runsOn"];
  /** The schedule in words, with the computer it runs on. */
  schedule: string;
  /**
   * What the menu skips, and what it calls that: the next run by its time,
   * `at`, or with none, the runs that didn't finish.
   */
  skip?: { at?: number; label: string };
  title: string;
}

/**
 * When the scheduled run the chat was last asked for started: nothing where
 * the person has written after it, whose turn it then is.
 */
function runStartedAt(
  messages: readonly TranscriptMessage[],
): number | undefined {
  const asked = messages.findLast(
    (message) =>
      message.role === "user" &&
      (startsScheduledRun(message) || opensTurn(message)),
  );
  return asked && startsScheduledRun(asked)
    ? asked.metadata.createdAt.getTime()
    : undefined;
}

/** Skipping the runs that didn't finish, the no to what the bar asks about them. */
function skipUnfinishedOf({ first, last }: { first: number; last: number }) {
  return { label: first === last ? "Skip This Run" : "Skip These Runs" };
}

/**
 * What the bar over the chat's reply box shows: the run under way, the runs
 * it or its other computer missed, the run the app closed on, Paused, or its
 * next run. A run its model refused or that failed isn't one of them, since
 * the reply it ended on says so. No state for a chat with no schedule, an
 * archived one, which runs nothing, or one with no run left and none that
 * waits on the person.
 */
export function useScheduleBar({
  chatId,
  isWorking,
  messages,
}: {
  chatId: ChatId;
  /** Whether the chat is on a turn, here or on another computer. */
  isWorking: boolean;
  messages: readonly TranscriptMessage[];
}): {
  /** Whether the chat's schedule is known yet. */
  isAnswered: boolean;
  state: ScheduleBarState | undefined;
} {
  const { data: schedule, isSuccess: isAnswered } = useQuery({
    ...chatListOptions(),
    select: (list): null | Schedule =>
      list.find((chat) => chat.id === chatId && !chat.archived)?.schedule ??
      null,
  });
  const now = useNow(CLOCK_MS);
  const computerOf = useScheduleComputers(schedule ? [schedule] : []);
  const { data: unfinished } = useQuery({
    ...unfinishedRunsOptions(),
    select: (list) => list.find((run) => run.chatId === chatId),
  });
  if (!schedule) {
    return { isAnswered, state: undefined };
  }

  const computer = computerOf(schedule);
  // The run asked for in its place takes over once its message is here.
  const isTakenOver =
    unfinished?.progress === "asking" ||
    (unfinished?.progress === "running" &&
      messages.some(
        ({ metadata, role }) =>
          role === "user" && metadata.createdAt.getTime() > unfinished.last,
      ));
  const waiting = isTakenOver ? undefined : unfinished;
  const isStarting = waiting?.progress !== undefined;
  const [next, after] = comingRuns(schedule.rule, now, 2);
  const words = scheduleWords(schedule.rule, displayLocale, {
    at: next ?? now,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const known = {
    ...(computer !== undefined && { computer }),
    ...(next !== undefined && {
      next,
      ...(!schedule.paused && {
        skip: { at: next, label: skipLabel({ after, next, now }) },
      }),
    }),
    runsOn: schedule.runsOn,
    schedule: computer === undefined ? words : `${words} on ${computer.name}`,
  };
  const startedAt = isWorking ? runStartedAt(messages) : undefined;
  if (startedAt !== undefined) {
    return {
      isAnswered,
      state: {
        ...known,
        id: "running",
        line: startedLine(startedAt, now),
        title: "Running",
      },
    };
  }
  if (waiting?.reason === "appClosed") {
    return {
      isAnswered,
      state: {
        ...known,
        id: "missed",
        isStarting,
        line: isStarting ? WAITING_TO_RUN : `${APP_NAME} was closed.`,
        skip: skipUnfinishedOf(waiting),
        title: missedTitle(waiting, now),
      },
    };
  }
  if (waiting?.reason === "cutOff") {
    return {
      isAnswered,
      state: {
        ...known,
        id: "cutOff",
        isStarting,
        line: isStarting
          ? WAITING_TO_RUN
          : `${APP_NAME} closed before it finished.`,
        skip: skipUnfinishedOf(waiting),
        title: stoppedTitle(waiting, now),
      },
    };
  }
  const upcoming =
    next === undefined
      ? undefined
      : waitingCaption({
          isLast: after === undefined,
          next,
          now,
          paused: schedule.paused,
        });
  const away =
    computer?.away === undefined || next === undefined || schedule.paused
      ? undefined
      : awayLine({ away: computer.away, name: computer.name });
  const warning = away !== undefined && { isWarning: true, line: away };
  if (computer?.isHere === false && waiting?.reason === "otherComputer") {
    return {
      isAnswered,
      state: {
        ...known,
        id: "missedElsewhere",
        line: upcoming ?? known.schedule,
        ...warning,
        skip: skipUnfinishedOf(waiting),
        title: missedElsewhereCaption(computer.name, waiting.missed ?? 1),
      },
    };
  }
  if (next === undefined || upcoming === undefined) {
    return { isAnswered, state: undefined };
  }
  const name = schedule.paused ? undefined : runTitle(schedule.rule, next);
  return {
    isAnswered,
    state: {
      ...known,
      id: schedule.paused ? "paused" : "next",
      line:
        name === undefined
          ? known.schedule
          : [name, computer && computerAlone(computer)]
              .filter(Boolean)
              .join(" · "),
      ...warning,
      title: upcoming,
    },
  };
}

/** A computer named in a place of its own: "This Mac", "Nora’s iMac". */
function computerAlone({ isHere, name }: ScheduleComputer): string {
  return isHere
    ? osConventions().computer
    : name.replace(/^another/, "Another");
}

/**
 * The bar over a scheduled chat's reply box: what its schedule is doing, the
 * buttons for that, and the rest of what can be done to it in a menu. A card
 * the chat waits on the person with takes its place.
 */
export function ScheduleBar({
  bar: { isAnswered, state },
  chatId,
  hasQuestion,
  isWorking,
  onStop,
}: {
  bar: ReturnType<typeof useScheduleBar>;
  chatId: ChatId;
  /** Whether a question the chat asked is up in the bar's place. */
  hasQuestion: boolean;
  /** Whether the chat is on a turn, when no run can be started. */
  isWorking: boolean;
  onStop: () => void;
}) {
  const hasAsk = (useAsks(chatId)?.length ?? 0) > 0;
  const openInstructions = useSetAtom(scheduleInstructionsModalAtom);
  return (
    <ComposerDock
      first={hasQuestion || hasAsk ? undefined : state}
      isAnswered={isAnswered}
    >
      {(card) => {
        // The card is what it was as it came up; what it shows moves on.
        const shown = state?.id === card.id ? state : card;
        return (
          <div className="@container/schedule pb-2">
            <ChatBox
              aria-label="Schedule"
              className="rounded-2xl py-0"
              isWide
              role="group"
            >
              <div className="flex min-h-12.5 items-center gap-2.5 py-2">
                <span
                  aria-hidden
                  className="grid size-5 shrink-0 place-items-center text-foreground/65"
                >
                  <StateIcon id={shown.id} />
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className="truncate text-sm leading-5 font-medium"
                    title={shown.title}
                  >
                    {shown.title}
                  </div>
                  <div className="flex min-w-0 text-xs leading-4 text-muted-foreground">
                    <span
                      className={cn(
                        "truncate",
                        shown.isWarning &&
                          "text-warning-700 dark:text-warning-300",
                      )}
                      title={shown.line}
                    >
                      {shown.line}
                    </span>
                    <span aria-hidden className="shrink-0 px-1">
                      ·
                    </span>
                    <button
                      className="shrink-0 hover:text-foreground hover:underline"
                      onClick={() => {
                        openInstructions({ chatId });
                      }}
                      type="button"
                    >
                      Instructions
                    </button>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <BarActions
                    chatId={chatId}
                    isWorking={isWorking}
                    onStop={onStop}
                    state={shown}
                  />
                </div>
              </div>
              {shown.id === "next" &&
                !runsElsewhere(shown) &&
                !isUpdateMemoriesChat(chatId) && <OpenAtLoginOffer />}
            </ChatBox>
          </div>
        );
      }}
    </ComposerDock>
  );
}

/** Whether another of the person's computers runs the schedule. */
function runsElsewhere({ computer }: ScheduleBarState): boolean {
  return computer?.isHere === false;
}

function StateIcon({ id }: { id: ScheduleBarState["id"] }) {
  if (id === "running") {
    return <Spinner className="size-4" delay={0} thickness={1.5} />;
  }
  if (id === "cutOff") {
    return <IconWithDot dot="stopped" shape="scheduled" size={16} />;
  }
  return id === "paused" ? (
    <PauseCircleIcon className="size-4" />
  ) : (
    <ClockIcon className="size-4" />
  );
}

/**
 * The bar's buttons and its menu: only Stop while a run is under way, and
 * Continue alone for one the app closed on.
 */
function BarActions({
  chatId,
  isWorking,
  onStop,
  state,
}: {
  chatId: ChatId;
  isWorking: boolean;
  onStop: () => void;
  state: ScheduleBarState;
}) {
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  const runMissed = useMutation(
    rpcClient.workspace.chats.runMissed.mutationOptions(),
  );
  const runNow = useMutation(
    rpcClient.workspace.chats.runScheduleNow.mutationOptions(),
  );
  const move = useMoveSchedules();
  const { id, next } = state;
  const isElsewhere = runsElsewhere(state);
  if (id === "running") {
    return <BarButton icon={StopIcon} label="Stop" onClick={onStop} />;
  }
  if (id === "cutOff") {
    return (
      <>
        <BarButton
          disabled={isWorking || state.isStarting}
          icon={PlayIcon}
          keepsWords
          label="Continue"
          onClick={() => {
            runMissed.mutate({ ids: [chatId] });
          }}
          variant="brand"
        />
        <ScheduleMenu
          chatId={chatId}
          hasPause={next !== undefined}
          runOnce={undefined}
          state={state}
        />
      </>
    );
  }
  const runOnce = {
    label: "Run Once on This Computer",
    onRun: () => {
      runNow.mutate({ id: chatId });
    },
  };
  // A schedule another computer runs with no run left has none to move.
  const isRunOnceShown = isElsewhere && next === undefined;
  return (
    <>
      {!isElsewhere ? (
        <BarButton
          disabled={isWorking || state.isStarting}
          icon={PlayIcon}
          label="Run Now"
          onClick={() => {
            if (id === "missed") {
              runMissed.mutate({ ids: [chatId] });
            } else {
              runNow.mutate({ id: chatId });
            }
          }}
        />
      ) : isRunOnceShown ? (
        <BarButton
          disabled={isWorking}
          icon={PlayIcon}
          keepsWords
          label={runOnce.label}
          onClick={runOnce.onRun}
        />
      ) : (
        <BarButton
          icon={DesktopIcon}
          keepsWords
          label="Move Here"
          onClick={() => {
            move([chatId]);
          }}
        />
      )}
      {id === "paused" ? (
        <BarButton
          icon={PlayCircleIcon}
          keepsWords
          label="Resume"
          onClick={() => {
            change.mutate({ change: { kind: "resume" }, id: chatId });
          }}
          variant="brand"
        />
      ) : (
        next !== undefined && (
          <BarButton
            icon={PauseIcon}
            label="Pause"
            onClick={() => {
              change.mutate({ change: { kind: "pause" }, id: chatId });
            }}
          />
        )
      )}
      <ScheduleMenu
        chatId={chatId}
        runOnce={
          !isElsewhere || isRunOnceShown
            ? undefined
            : { ...runOnce, disabled: isWorking }
        }
        state={state}
      />
    </>
  );
}

/** One of the bar's buttons: only its icon where the bar is narrow, unless it `keepsWords`. */
function BarButton({
  icon: ButtonIcon,
  keepsWords = false,
  label,
  variant = "secondary",
  ...props
}: Omit<ComponentProps<typeof Button>, "children" | "size"> & {
  icon: Icon;
  keepsWords?: boolean;
  label: string;
}) {
  return (
    <Button size="compact" type="button" variant={variant} {...props}>
      <ButtonIcon />
      <span className={keepsWords ? undefined : "@max-md/schedule:sr-only"}>
        {label}
      </span>
    </Button>
  );
}

/** What a person does to a schedule less often, behind the bar's three dots. */
function ScheduleMenu({
  chatId,
  hasPause = false,
  runOnce,
  state: { next, runsOn, schedule, skip },
}: {
  chatId: ChatId;
  /** Whether Pause is here, where the bar has no button for it. */
  hasPause?: boolean;
  /** One run here of a schedule another computer runs. */
  runOnce: undefined | { disabled: boolean; label: string; onRun: () => void };
  state: ScheduleBarState;
}) {
  const change = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  const skipUnfinished = useMutation(
    rpcClient.workspace.chats.skipUnfinished.mutationOptions(),
  );
  const putInBox = useSetAtom(startMessageInPromptAtom);
  const skipItem = skip && (
    <DropdownMenuItem
      onSelect={() => {
        if (skip.at === undefined) {
          skipUnfinished.mutate({ ids: [chatId] });
        } else {
          change.mutate({
            change: { at: skip.at, kind: "skip" },
            id: chatId,
          });
        }
      }}
    >
      <SkipForwardIcon />
      {skip.label}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label="Schedule menu"
          className="size-7 px-0 data-[state=open]:bg-foreground/6"
          size="compact"
          variant="ghost-muted"
        >
          <DotsThreeIcon className="size-4.5" weight="bold" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-max max-w-80 min-w-58"
        side="top"
      >
        <DropdownMenuLabel className="px-3 text-[13px] font-normal text-muted-foreground">
          {schedule}
        </DropdownMenuLabel>
        {skip?.at === undefined && skipItem}
        {runOnce && (
          <DropdownMenuItem
            disabled={runOnce.disabled}
            onSelect={runOnce.onRun}
          >
            <PlayIcon />
            {runOnce.label}
          </DropdownMenuItem>
        )}
        {skip?.at !== undefined && skipItem}
        {hasPause && (
          <DropdownMenuItem
            onSelect={() => {
              change.mutate({ change: { kind: "pause" }, id: chatId });
            }}
          >
            <PauseIcon />
            Pause
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          onSelect={() => {
            putInBox({
              key: { chatId, scope: "chat" },
              start: "Change the schedule:",
            });
          }}
        >
          <PencilSimpleIcon />
          Change Schedule…
        </DropdownMenuItem>
        {/* A schedule with no run left has none to move. */}
        {next !== undefined && <RunsOnMenu chatId={chatId} runsOn={runsOn} />}
        <DropdownMenuItem
          onSelect={() => {
            openBuiltInPage(SCREENS.scheduled.href);
          }}
        >
          <ClockIcon />
          All Scheduled Chats
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            change.mutate({ change: { kind: "stop" }, id: chatId });
          }}
          variant="destructive"
        >
          <XIcon />
          Stop Scheduling
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The person's computers and how each stands, the one that runs the schedule
 * checked: a pick moves the schedule there. Nothing with one computer.
 */
function RunsOnMenu({
  chatId,
  runsOn,
}: {
  chatId: ChatId;
  runsOn: Schedule["runsOn"];
}) {
  const move = useMoveSchedules();
  const choices = useRunsOnChoices(runsOn);
  if (choices.length === 0) {
    return null;
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <DesktopIcon />
        Runs On
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-w-80 min-w-58">
        {choices.map(
          ({ device, form, isCurrent, isHere, isTooOld, name, state }) => (
            <DropdownMenuCheckboxItem
              checked={isCurrent}
              disabled={isTooOld}
              key={device}
              onSelect={() => {
                if (!isCurrent) {
                  move([chatId], isHere ? undefined : { device, name });
                }
              }}
            >
              <DeviceIcon form={form} />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="shrink-0 pl-4 text-xs text-muted-foreground">
                {state}
              </span>
            </DropdownMenuCheckboxItem>
          ),
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/**
 * A second row in the bar of a schedule that runs on this computer, while the
 * app doesn't open at login: an offer to have it, since a schedule runs only
 * while the app runs. Shown until the person answers it once, either way.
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
    <div className="flex items-center gap-2.5 border-t border-border py-2 pl-7.5">
      <span className="min-w-0 flex-1 text-[13px] leading-5 text-pretty text-muted-foreground">
        Scheduled chats run only while {APP_NAME} is running
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          disabled={setOpenAtLogin.isPending}
          onClick={() => {
            setOpenAtLogin.mutate({ enabled: true });
            answer.mutate(undefined);
          }}
          size="compact"
          type="button"
          variant="secondary"
        >
          Open at login
        </Button>
        <Button
          aria-label="Dismiss"
          className="size-7 px-0"
          onClick={() => {
            answer.mutate(undefined);
          }}
          size="compact"
          type="button"
          variant="ghost-muted"
        >
          <XIcon className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}
