import { displayLocale } from "@/client/lib/display-locale";
import { Button } from "@/client/components/ui/button";
import { formatElapsed } from "@/client/lib/format-time";
import { cn } from "@/client/lib/utils";
import { CheckSquareIcon } from "@phosphor-icons/react/CheckSquare";
import { FilmSlateIcon } from "@phosphor-icons/react/FilmSlate";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { TerminalWindowIcon } from "@phosphor-icons/react/TerminalWindow";
import { use, useState } from "react";

import { ChatLineIcon } from "../chat-line";
import { BashCommandPreview } from "../message-part/bash-command-section";
import { type RunningItem } from "./running-work";
import { ScreenLinkButton } from "../screen-link-button";
import { taskHref } from "../window/tab-location";
import { TranscriptSurfaceContext } from "./surface";
import { LiveChatContext } from "./transcript-data";

const CLOCK_TIME = new Intl.DateTimeFormat(displayLocale, {
  hour: "numeric",
  minute: "2-digit",
});

/**
 * One row per thing still running: its mark, its name, what it is at, and its
 * clock, which turns into Stop under the pointer. A task's row opens the task;
 * a command's opens onto the command itself; a video's goes to its space in
 * the chat. A video has no Stop: its provider goes on with it, and may charge
 * for it, whatever happens here.
 */
export function RunningWorkList({
  hasSpace,
  items,
  now,
  onOpenTask,
  onShowSpace,
}: {
  /** Whether a video has a space in the chat to go to. */
  hasSpace: (item: RunningItem) => boolean;
  items: readonly RunningItem[];
  now: number;
  onOpenTask: () => void;
  onShowSpace: (item: RunningItem) => void;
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
        ) : item.kind === "video" ? (
          <VideoRow
            item={item}
            key={item.id}
            now={now}
            onPress={
              hasSpace(item)
                ? () => {
                    onShowSpace(item);
                  }
                : undefined
            }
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

/** The clock, and Stop in its place under the pointer or the keyboard's focus of a `group/run` row. */
export function ClockOrStop({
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
          "pointer-events-none col-start-1 row-start-1 self-center text-xs text-faint-foreground tabular-nums",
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

/** A task's step goes under its name, so a long name leaves it room. */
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
  const chat = use(LiveChatContext);
  const open = () => {
    surface?.onOpenTask(item.id);
    onOpenTask();
  };
  const className =
    "flex min-w-0 flex-1 items-start gap-2 rounded-md text-left";
  const face = (
    <>
      <ChatLineIcon className="mt-0.5">
        <CheckSquareIcon />
      </ChatLineIcon>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate leading-5">{item.title}</span>
        <span className="brand-shiny-text truncate text-xs">{item.step}</span>
      </span>
    </>
  );
  return (
    <li className={cn(ROW, "h-12")}>
      {chat === undefined ? (
        <button className={className} onClick={open} type="button">
          {face}
        </button>
      ) : (
        <ScreenLinkButton
          className={className}
          href={taskHref(item.id, chat)}
          open={open}
          title={item.title}
        >
          {face}
        </ScreenLinkButton>
      )}
      <ClockOrStop
        clock={formatElapsed(now - item.startedAt.getTime())}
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

function VideoRow({
  item,
  now,
  onPress,
}: {
  item: Extract<RunningItem, { kind: "video" }>;
  now: number;
  onPress: (() => void) | undefined;
}) {
  const className =
    "flex min-w-0 flex-1 items-center gap-2 rounded-md text-left";
  const face = (
    <>
      <ChatLineIcon>
        <FilmSlateIcon />
      </ChatLineIcon>
      <span className="min-w-0 shrink truncate">{item.title}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {item.model}
      </span>
    </>
  );
  return (
    <li className={ROW}>
      {onPress ? (
        <button className={className} onClick={onPress} type="button">
          {face}
        </button>
      ) : (
        <span className={className}>{face}</span>
      )}
      <ClockOrStop
        clock={formatElapsed(now - item.startedAt.getTime())}
        label=""
        onStop={undefined}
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
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left"
          onClick={() => {
            setIsOpen((open) => !open);
          }}
          type="button"
        >
          <ChatLineIcon>
            <TerminalWindowIcon />
          </ChatLineIcon>
          <span className="min-w-0 shrink truncate">{item.title}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {isDue && item.dueAt !== undefined
              ? `Ends at ${CLOCK_TIME.format(item.dueAt)}`
              : "Command"}
          </span>
        </button>
        <ClockOrStop
          clock={formatElapsed(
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
