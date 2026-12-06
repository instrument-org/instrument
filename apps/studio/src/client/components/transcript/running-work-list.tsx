import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { cn } from "@/client/lib/utils";
import { type ChatId } from "@instrument-org/workspace/client";
import { CheckSquareIcon } from "@phosphor-icons/react/CheckSquare";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { TerminalWindowIcon } from "@phosphor-icons/react/TerminalWindow";
import { use, useState } from "react";

import { BashCommandPreview } from "../message-part/bash-command-section";
import { LiveTranscriptSurface } from "./live-surface";
import { type RunningItem, runningWorkLabel } from "./running-work";
import { TranscriptSurfaceContext } from "./surface";
import { formatClock, useTicking } from "./time";
import { useRunningWork } from "./transcript-data";

const CLOCK_TIME = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

/**
 * What of the chat still runs, in its head: the same words and list as the
 * line at the chat's end, so a person scrolled up reads the same thing. Draws
 * nothing while nothing runs.
 */
export function RunningWorkBadge({ chatId }: { chatId: ChatId }) {
  return (
    <LiveTranscriptSurface chat={chatId}>
      <RunningBadge />
    </LiveTranscriptSurface>
  );
}

function RunningBadge() {
  const items = useRunningWork();
  const [isOpen, setIsOpen] = useState(false);
  if (items.length === 0) {
    return null;
  }
  const Mark = items.some((item) => item.kind === "task")
    ? CheckSquareIcon
    : TerminalWindowIcon;
  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <button
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground data-[state=open]:bg-accent"
          type="button"
        >
          <Mark className="size-4" />
          {runningWorkLabel(items)}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-110 overflow-y-auto rounded-2xl p-1 scroll-fade-none"
        maxHeight="420px"
      >
        <TickingList
          items={items}
          onOpenTask={() => {
            setIsOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Split from the badge so its clock ticks only while the list is open. */
function TickingList({
  items,
  onOpenTask,
}: {
  items: readonly RunningItem[];
  onOpenTask: () => void;
}) {
  const now = useTicking(true);
  return <RunningWorkList items={items} now={now} onOpenTask={onOpenTask} />;
}

/**
 * One row per thing still running: its mark, its name, what it is at, and its
 * clock, which turns into Stop under the pointer. A task's row opens the task;
 * a command's opens onto the command itself.
 */
export function RunningWorkList({
  items,
  now,
  onOpenTask,
}: {
  items: readonly RunningItem[];
  now: number;
  onOpenTask: () => void;
}) {
  return (
    <ul className="flex flex-col">
      {items.map((item) =>
        item.kind === "task" ? (
          <TaskRow
            item={item}
            key={item.id}
            now={now}
            onOpenTask={onOpenTask}
          />
        ) : (
          <CommandRow item={item} key={item.id} now={now} />
        ),
      )}
    </ul>
  );
}

const ROW =
  "group/run flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-sm hover:bg-foreground/5";

/** The clock, and Stop in its place under the pointer or the keyboard's focus. */
function ClockOrStop({
  clock,
  label,
  onStop,
}: {
  clock: string;
  label: string;
  onStop: (() => void) | undefined;
}) {
  return (
    <span className="grid shrink-0 justify-items-end">
      {/* Faded out, the clock is a layer of its own over Stop, so it takes no presses. */}
      <span
        className={cn(
          "pointer-events-none col-start-1 row-start-1 self-center text-xs text-muted-foreground tabular-nums",
          onStop &&
            "group-focus-within/run:opacity-0 group-hover/run:opacity-0",
        )}
      >
        {clock}
      </span>
      {onStop && (
        <Button
          aria-label={label}
          className="col-start-1 row-start-1 opacity-0 group-focus-within/run:opacity-100 group-hover/run:opacity-100"
          onClick={onStop}
          size="xs"
          variant="outline"
        >
          <StopIcon weight="fill" />
          Stop
        </Button>
      )}
    </span>
  );
}

function TaskRow({
  item,
  now,
  onOpenTask,
}: {
  item: Extract<RunningItem, { kind: "task" }>;
  now: number;
  onOpenTask: () => void;
}) {
  const surface = use(TranscriptSurfaceContext);
  return (
    <li className={ROW}>
      <button
        className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none"
        onClick={() => {
          surface?.onOpenTask(item.id);
          onOpenTask();
        }}
        type="button"
      >
        <span className="flex size-5 shrink-0 items-center justify-center">
          <CheckSquareIcon className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 shrink truncate">{item.title}</span>
        <span className="brand-shiny-text min-w-0 flex-1 truncate text-xs">
          {item.step}
        </span>
      </button>
      <ClockOrStop
        clock={formatClock(now - item.startedAt.getTime())}
        label="Stop this task"
        onStop={
          item.stoppable
            ? () => {
                surface?.onStopTask(item.id);
              }
            : undefined
        }
      />
    </li>
  );
}

function CommandRow({
  item,
  now,
}: {
  item: Extract<RunningItem, { kind: "command" }>;
  now: number;
}) {
  const surface = use(TranscriptSurfaceContext);
  const [isOpen, setIsOpen] = useState(false);
  const isDue = item.dueAt !== undefined && item.dueAt > now;
  return (
    <li className="flex flex-col">
      <div className={ROW}>
        <button
          aria-expanded={isOpen}
          className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none"
          onClick={() => {
            setIsOpen((open) => !open);
          }}
          type="button"
        >
          <span className="flex size-5 shrink-0 items-center justify-center">
            <TerminalWindowIcon className="size-4 text-muted-foreground" />
          </span>
          <span className="min-w-0 shrink truncate">{item.title}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {isDue && item.dueAt !== undefined
              ? `Ends at ${CLOCK_TIME.format(item.dueAt)}`
              : "Command"}
          </span>
        </button>
        <ClockOrStop
          clock={formatClock(
            isDue && item.dueAt !== undefined
              ? item.dueAt - now
              : now - item.startedAt.getTime(),
          )}
          label="Stop this command"
          onStop={() => {
            surface?.onStopCommand(item);
          }}
        />
      </div>
      {isOpen && (
        <div className="mx-2 mb-1 overflow-hidden rounded-xl border border-border">
          <BashCommandPreview className="p-3 text-xs" command={item.command} />
        </div>
      )}
    </li>
  );
}
