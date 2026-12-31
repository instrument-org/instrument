import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/client/components/ui/dropdown-menu";
import { displayLocale } from "@/client/lib/display-locale";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { NEW_SCHEDULED_CHAT_WORDS } from "@/shared/new-scheduled-chat";
import { runTimeWords } from "@/shared/run-time-words";
import { chatHref } from "@/shared/window/window-href";
import { scheduleWords } from "@instrument-org/workspace/client";
import { PauseIcon } from "@phosphor-icons/react/Pause";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { PlayCircleIcon } from "@phosphor-icons/react/PlayCircle";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { useMutation } from "@tanstack/react-query";

import { RowMenu } from "./app-page-parts";
import { useWindow } from "./context";
import { useScheduleInBox } from "./schedule-in-box";
import {
  ROW_CONTROLS,
  RowButton,
  SCHEDULED_CARD,
  ScheduledRowLink,
  ScheduledSection,
} from "./scheduled-parts";
import {
  type ScheduledChat,
  useMoveScheduleHere,
  useOtherComputers,
  useScheduledChats,
} from "./scheduled-chats";
import { UnfinishedRuns, useUnfinishedChats } from "./unfinished-runs";

/**
 * The Scheduled chats page: the runs that didn't finish on top, for the
 * person to run or skip (`UnfinishedRuns`), then every chat whose schedule
 * has a run left, soonest first and the paused ones last.
 */
export function ScheduledPage() {
  const appWindow = useWindow();
  const { now, scheduled } = useScheduledChats();
  const unfinished = useUnfinishedChats();
  const computerOf = useOtherComputers(
    scheduled.map(({ schedule }) => schedule),
  );
  const isEmpty = scheduled.length === 0 && unfinished.length === 0;
  return (
    <div
      className="h-full min-h-0 overflow-y-auto scroll-fade-b outline-none"
      {...{ [FOLLOWS_SLIDE]: 1024 }}
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-5xl px-4 pt-10 pb-20 @xl/app-content:px-10 @xl/app-content:pt-12">
        <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h1 className="font-serif text-3xl leading-tight font-normal tracking-tight">
            Scheduled chats
          </h1>
          <Button
            onClick={() => {
              appWindow.ask(NEW_SCHEDULED_CHAT_WORDS);
            }}
            size="sm"
            variant="outline"
            {...{ [FOLLOWS_SLIDE]: "end" }}
          >
            <PlusIcon className="size-3.5" weight="bold" />
            New Scheduled Chat
          </Button>
        </header>
        {unfinished.length > 0 && <UnfinishedRuns unfinished={unfinished} />}
        {scheduled.length > 0 && (
          <ScheduledSection
            title={
              unfinished.length > 0
                ? "All scheduled chats"
                : scheduled.length === 1
                  ? "1 scheduled chat"
                  : `${scheduled.length.toLocaleString(displayLocale)} scheduled chats`
            }
          >
            <ul className={SCHEDULED_CARD}>
              {scheduled.map((row) => (
                <ScheduledRow
                  computer={computerOf(row.schedule)}
                  key={row.chat.id}
                  now={now}
                  {...row}
                />
              ))}
            </ul>
          </ScheduledSection>
        )}
        {isEmpty && (
          <div className="mt-6 grid h-40 place-items-center rounded-xl bg-card text-sm text-muted-foreground shadow-xs">
            No scheduled chats yet
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One scheduled chat: its rule, and its next run, or Resume while it is
 * paused. Run Now, Pause and its menu show on the row under the pointer or
 * with the keyboard in it.
 */
function ScheduledRow({
  chat,
  computer,
  next,
  now,
  schedule,
}: ScheduledChat & {
  /** The other computer's name; nothing when it runs on this one. */
  computer: string | undefined;
  now: number;
}) {
  const appWindow = useWindow();
  const scheduleInBox = useScheduleInBox();
  const moveHere = useMoveScheduleHere();
  const { mutate: change } = useMutation(
    rpcClient.workspace.chats.changeSchedule.mutationOptions(),
  );
  const { mutate: runNow } = useMutation(
    rpcClient.workspace.chats.runScheduleNow.mutationOptions(),
  );
  const { id } = chat;
  const run = () => {
    runNow({ id });
  };
  const open = () => {
    appWindow.openScreen(chatHref(id));
  };
  const rule = scheduleWords(schedule.rule, displayLocale, {
    at: next,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const isWorking = chat.status === "working";
  const isHere = computer === undefined;
  return (
    <li className="group/row relative flex min-h-15 items-center gap-1.5 pr-3.5 pl-4 hover:bg-foreground/3">
      <ScheduledRowLink
        chat={chat}
        line={
          schedule.paused ? "Paused" : isHere ? rule : `${rule} on ${computer}`
        }
      />
      {schedule.paused ? (
        <span className={ROW_CONTROLS}>
          <RowButton
            chat={chat}
            icon={<PlayCircleIcon />}
            label="Resume"
            onClick={() => {
              change({ change: { kind: "resume" }, id });
            }}
          />
        </span>
      ) : (
        <span className="hidden shrink-0 text-[13px] text-muted-foreground tabular-nums @md/app-content:block">
          {runTimeWords(next, now, displayLocale)}
        </span>
      )}
      {/* Off screen at rest but still in the Tab order, so the keyboard brings
          it up, placed by the row so it takes no room outside the page. */}
      <span className="sr-only shrink-0 group-hover/row:not-sr-only group-has-focus-visible/row:not-sr-only group-has-data-[state=open]/row:not-sr-only">
        <span className={cn("flex items-center gap-1.5 pl-1.5", ROW_CONTROLS)}>
          {!schedule.paused && (
            <>
              {isHere ? (
                <RowButton
                  chat={chat}
                  disabled={isWorking}
                  icon={<PlayIcon />}
                  label="Run Now"
                  onClick={run}
                  shrinks
                />
              ) : (
                <RowButton
                  chat={chat}
                  label="Move Here"
                  onClick={() => {
                    moveHere(id);
                  }}
                />
              )}
              <RowButton
                chat={chat}
                icon={<PauseIcon />}
                label="Pause"
                onClick={() => {
                  change({ change: { kind: "pause" }, id });
                }}
                shrinks
              />
            </>
          )}
          <RowMenu label={`More: ${chat.title}`}>
            {(schedule.paused || !isHere) && (
              <DropdownMenuItem disabled={isWorking} onSelect={run}>
                {isHere ? "Run Now" : "Run Once on This Computer"}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() => {
                scheduleInBox(chat).run();
                open();
              }}
            >
              Change Schedule…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={open}>Open Chat</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                change({ change: { kind: "stop" }, id });
              }}
              variant="destructive"
            >
              Stop Scheduling
            </DropdownMenuItem>
          </RowMenu>
        </span>
      </span>
    </li>
  );
}
