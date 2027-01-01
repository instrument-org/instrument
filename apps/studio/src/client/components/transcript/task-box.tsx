import { formatDuration, formatElapsed } from "@/client/lib/format-time";
import { cn } from "@/client/lib/utils";
import {
  doneCount,
  type TaskBox,
  type TaskRow,
} from "@instrument-org/workspace/client";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { use } from "react";

import { ChatBox, ChatBoxHead, ChatBoxIcon } from "../chat-box";
import { WorkingMark } from "../icons/working-mark";
import { ScreenLinkButton } from "../screen-link-button";
import { ShimmerSweep } from "../shimmer-sweep";
import { useReleaseAutoScroll } from "../transcript-scroll-context";
import { taskHref } from "../window/tab-location";
import { Badges } from "./activity-row";
import { FOLD_TRANSITION } from "./card-motion";
import { useKeptOpen } from "./kept-open";
import { ClockOrStop } from "./running-work-list";
import { type TaskCardFacts, TranscriptSurfaceContext } from "./surface";
import { TaskMark, type TaskStanding, taskStanding } from "./task-card";
import { useTicking } from "./time";
import { LiveChatContext, useBoxFacts } from "./transcript-data";

interface BoxedTask {
  facts: TaskCardFacts | undefined;
  row: TaskRow;
  /** Absent for one the chat no longer has, a branch's copy of a card. */
  standing: "working" | TaskStanding | undefined;
}

/** The most tasks a box shows a line each for before the reader opens it. */
const STARTS_OPEN_MAX = 3;

/**
 * Tasks the chat started together, as one box in place of a card each: what
 * the agent called the work, how many of them are done, and the time from the
 * first one's start. It keeps its height as they finish, and opens onto a line
 * per task in the order they started: from the start for two or three, whose
 * lines take no more room than their cards would, and at a press for more. A
 * press closes it too. Once none is working, one
 * that failed shows its line with the box closed, so a gap in the work is seen
 * without looking for it.
 */
export function TaskBoxView({ box }: { box: TaskBox }) {
  const allFacts = useBoxFacts(box.tasks);
  const tasks = box.tasks.map((row, index): BoxedTask => {
    const facts = allFacts[index];
    return {
      facts,
      row,
      standing: facts?.gone
        ? undefined
        : facts?.working === false
          ? taskStanding(facts)
          : "working",
    };
  });
  const isWorking = tasks.some(({ standing }) => standing === "working");
  const now = useTicking(isWorking);
  const [chosenOpen, setIsOpen] = useKeptOpen(`tasks:${box.id}`);
  const isOpen = chosenOpen ?? box.tasks.length <= STARTS_OPEN_MAX;
  const releaseAutoScroll = useReleaseAutoScroll();
  const isReduced = useReducedMotion();
  const shown = isOpen
    ? tasks
    : isWorking
      ? []
      : tasks.filter(({ standing }) => standing === "failed");
  const title = titleOf(box.tasks);
  const count = countOf(tasks);
  const span = spanOf(tasks, now);
  const standing = standingOf(tasks);
  return (
    <ChatBox>
      <div className="group/head relative">
        <ChatBoxHead
          end={
            span !== undefined && (
              <span>
                {isWorking ? formatElapsed(span) : formatDuration(span)}
              </span>
            )
          }
          icon={
            isWorking ? (
              <WorkingMark />
            ) : (
              standing && <TaskMark standing={standing} />
            )
          }
          isCentered
          title={
            // Its `after` reaches the box's edges, so a press anywhere on the
            // head is the button's.
            <button
              aria-expanded={isOpen}
              className="flex min-h-9.25 w-full min-w-0 flex-col justify-center text-left outline-none after:absolute after:-inset-x-3.5 after:-inset-y-3 after:rounded-xl"
              onClick={() => {
                releaseAutoScroll();
                setIsOpen(!isOpen);
              }}
              type="button"
            >
              <span
                className={cn(
                  "block max-w-full min-w-0 truncate",
                  isWorking
                    ? "brand-shiny-text"
                    : "font-normal text-foreground",
                )}
              >
                {title}
                {isWorking && <ShimmerSweep text={title} />}
              </span>
              <span className="mt-px block h-4 max-w-full truncate text-xs font-normal text-faint-foreground tabular-nums group-hover/head:text-muted-foreground">
                {count}
              </span>
            </button>
          }
        />
      </div>
      <AnimatePresence initial={false}>
        {shown.length > 0 && (
          <motion.div
            animate={{ height: "auto", opacity: 1 }}
            // Room for a lit line to reach past the box's words.
            className="-mx-2 overflow-hidden px-2"
            exit={{ height: 0, opacity: 0 }}
            initial={{ height: 0, opacity: 0 }}
            key="tasks"
            transition={isReduced ? { duration: 0 } : FOLD_TRANSITION}
          >
            <ul className="mt-3 ml-7.5 flex flex-col border-t border-border pt-1.5">
              {shown.map((task) => (
                <TaskLine key={task.row.id} now={now} task={task} />
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </ChatBox>
  );
}

/**
 * One task in an opened box: its mark, its name, what it came to or is at,
 * and its time, which turns into Stop under the pointer. A press opens it. In
 * a narrow chat what it came to goes under its name, so both can be read.
 */
function TaskLine({ now, task }: { now: number; task: BoxedTask }) {
  const { facts, row, standing } = task;
  const { sessionId } = row;
  const surface = use(TranscriptSurfaceContext);
  const chat = use(LiveChatContext);
  const isWorking = standing === "working";
  const name = facts?.title ?? row.name ?? "Task";
  const computer = facts?.computer;
  const words = isWorking ? (facts?.step ?? "Starting") : facts?.ended;
  const span = isWorking ? now - startOf(task) : facts?.ranMs;
  const open = () => {
    if (sessionId) {
      surface?.onOpenTask(sessionId);
    }
  };
  const isDisabled =
    sessionId === undefined ||
    facts?.gone === true ||
    facts?.unstarted === true;
  const className =
    "flex h-full min-w-0 flex-1 items-center gap-2.5 text-left outline-none @max-[480px]/transcript:items-start @max-[480px]/transcript:py-1.5";
  const face = (
    <>
      <ChatBoxIcon>
        {isWorking ? (
          <span className="grid scale-75">
            <WorkingMark />
          </span>
        ) : (
          standing && <TaskMark standing={standing} />
        )}
      </ChatBoxIcon>
      <span className="flex min-w-0 flex-1 items-center gap-2.5 @max-[480px]/transcript:flex-col @max-[480px]/transcript:items-stretch @max-[480px]/transcript:gap-0">
        <span className="flex max-w-1/2 shrink-0 @max-[480px]/transcript:max-w-full @max-[480px]/transcript:leading-5">
          <span className="min-w-0 truncate">{name}</span>
          {computer && (
            <span className="max-w-1/2 shrink-0 truncate whitespace-pre text-muted-foreground">
              {` · ${computer}`}
            </span>
          )}
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2 @max-[480px]/transcript:h-4 @max-[480px]/transcript:flex-none @max-[480px]/transcript:gap-1.5 @max-[480px]/transcript:text-xs">
          <span className="min-w-0 flex-1 truncate text-muted-foreground @max-[480px]/transcript:flex-initial @max-[480px]/transcript:empty:hidden">
            {words === name ? null : words}
          </span>
          {facts && (
            <span className="flex shrink-0 empty:hidden">
              <Badges
                apps={facts.apps ?? []}
                files={facts.files}
                projects={facts.projects}
                readsHealth={facts.readsHealth}
                sites={facts.sites ?? []}
              />
            </span>
          )}
        </span>
      </span>
    </>
  );
  return (
    // The lit line reaches past the box's words on both sides, and its own
    // start and end where the head's do.
    <li className="group/run -mx-2 flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-[13px] hover:bg-foreground/5 @max-[480px]/transcript:h-12">
      {chat === undefined || isDisabled ? (
        <button
          className={className}
          disabled={isDisabled}
          onClick={open}
          type="button"
        >
          {face}
        </button>
      ) : (
        <ScreenLinkButton
          className={className}
          href={taskHref(sessionId, chat)}
          open={open}
          title={name}
        >
          {face}
        </ScreenLinkButton>
      )}
      <ClockOrStop
        clock={
          span === undefined
            ? ""
            : isWorking
              ? formatElapsed(span)
              : formatDuration(span)
        }
        label="Stop this task"
        onStop={
          facts?.stoppable && sessionId
            ? () => {
                surface?.onStopTask(sessionId);
              }
            : undefined
        }
      />
    </li>
  );
}

/** What the agent called the work, when every call that started a task called it the same. */
function titleOf(rows: readonly TaskRow[]): string {
  const [first] = rows;
  return first?.activity !== undefined &&
    rows.every((row) => row.activity === first.activity)
    ? first.activity
    : `${rows.length.toString()} tasks`;
}

/** "4 of 11 done, 1 waiting for you"; nothing once the chat has none of them. */
function countOf(tasks: readonly BoxedTask[]): string | undefined {
  const count = (standing: BoxedTask["standing"]) =>
    tasks.filter((task) => task.standing === standing).length;
  const total = tasks.length - count(undefined);
  if (total === 0) {
    return undefined;
  }
  const others = (
    [
      ["waiting", "waiting for you"],
      ["failed", "couldn’t finish"],
      ["stopped", "stopped"],
    ] as const
  ).flatMap(([standing, words]) => {
    const some = count(standing);
    return some > 0 ? [`${some.toString()} ${words}`] : [];
  });
  return [doneCount(count("done"), total), ...others].join(", ");
}

/** The mark of a box with none working: the one among its tasks' that most wants a look. */
function standingOf(tasks: readonly BoxedTask[]): TaskStanding | undefined {
  return (["failed", "waiting", "stopped", "done"] as const).find((standing) =>
    tasks.some((task) => task.standing === standing),
  );
}

function startOf({ facts, row }: BoxedTask): number {
  return (facts?.startedAt ?? row.startedAt).getTime();
}

/** From the first task's start to now, or to the last one's end; none where no time is known. */
function spanOf(tasks: readonly BoxedTask[], now: number): number | undefined {
  const start = Math.min(...tasks.map(startOf));
  if (tasks.some(({ standing }) => standing === "working")) {
    return now - start;
  }
  const ends = tasks.flatMap((task) =>
    task.facts?.ranMs === undefined ? [] : [startOf(task) + task.facts.ranMs],
  );
  return ends.length === 0 ? undefined : Math.max(...ends) - start;
}
