import { useScreenLink } from "@/client/hooks/use-screen-link";
import { cn } from "@/client/lib/utils";
import {
  workCardOf,
  type StoreId,
  turnsOf,
} from "@instrument-org/workspace/client";
import { ArrowDownIcon } from "@phosphor-icons/react/ArrowDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { QuestionIcon } from "@phosphor-icons/react/Question";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { StopCircleIcon } from "@phosphor-icons/react/StopCircle";
import { AnimatePresence } from "motion/react";
import { type ReactNode, use, useState } from "react";

import { ChatBox, ChatBoxHead } from "../chat-box";
import { WorkingMark } from "../icons/working-mark";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { ShimmerSweep } from "../shimmer-sweep";
import { WarningMark } from "../warning-mark";
import { taskHref } from "../window/tab-location";
import { Badges } from "./activity-row";
import { CardPresence, useCardOpens } from "./card-motion";
import { RollingText } from "./rolling-text";
import { WorkCardView } from "./work-card";
import { type TaskCardFacts, TranscriptSurfaceContext } from "./surface";
import {
  LiveChatContext,
  useIsCardAway,
  useIsTaskBeside,
  useTaskFacts,
  useTaskMessages,
} from "./transcript-data";
import { formatDuration, formatElapsed } from "@/client/lib/format-time";

import { useTicking } from "./time";

/**
 * A task the chat started or sent work to, where it did, standing for the
 * stretch of the task's log from there to the next message the chat sent it:
 * only the task's last stretch is ever live. One box from start to finish:
 * its mark at the left, what it is doing or came to over its name, and its
 * time at the right. The apps, sites and person's files that stretch reached
 * stand after its first line however it stands, the task's own Stop beside
 * the time on hover, and while it works the task's own live
 * card, since a chat's visual work is mostly its tasks', as long as nothing
 * comes after it in the chat: a card growing above words already there would
 * move them. It never folds.
 *
 * It comes up as the call that starts the task arrives, before the task
 * exists, as a card that is starting, and the same card carries on once the
 * task's id is known.
 */
export function TaskCardRow({
  from,
  name,
  sessionId,
  showsWork = true,
  startedAt,
}: {
  from?: StoreId.Message;
  name?: string;
  sessionId?: StoreId.Session;
  /** Whether its live card may show: only while nothing comes after it. */
  showsWork?: boolean;
  startedAt: Date;
}) {
  // The starting card and the live one are separate components, so what the
  // starting one showed is kept here, where it outlasts the swap.
  const [sawCall] = useState(sessionId === undefined);
  const [callName, setCallName] = useState(name);
  if (name !== undefined && name !== callName) {
    setCallName(name);
  }
  // The call's start moves later as it goes from written to running, so the
  // earliest one seen is kept and the clock never steps back.
  const [firstStart, setFirstStart] = useState(startedAt);
  if (startedAt < firstStart) {
    setFirstStart(startedAt);
  }
  return sessionId === undefined ? (
    <StartingTaskCard name={name} startedAt={firstStart} />
  ) : (
    <LiveTaskCard
      {...(from && { from })}
      {...(sawCall && {
        seenStarting: { at: firstStart, hasTitle: callName !== undefined },
      })}
      {...(callName !== undefined && { name: callName })}
      sessionId={sessionId}
      showsWork={showsWork}
      startedAt={startedAt}
    />
  );
}

/** What a card showed when it was first seen with its task known. */
type SeenAs = { hasTitle: boolean; working: boolean };

/** The card of a task whose call has not made it yet. */
function StartingTaskCard({
  name,
  startedAt,
}: {
  name?: string;
  startedAt: Date;
}) {
  const now = useTicking(true);
  const [hadName] = useState(name !== undefined);
  return (
    <TaskCardFace
      disabled
      firstLine="Starting"
      isWorking
      nameArrives={name !== undefined && !hadName}
      span={now - startedAt.getTime()}
      {...(name !== undefined && { title: name })}
    />
  );
}

function LiveTaskCard({
  from,
  name,
  seenStarting,
  sessionId,
  showsWork,
  startedAt,
}: {
  from?: StoreId.Message;
  /** The name its call gave, until the task's own title is known. */
  name?: string;
  /** What the starting card showed, when this row was on screen as one. */
  seenStarting?: { at: Date; hasTitle: boolean };
  sessionId: StoreId.Session;
  showsWork: boolean;
  startedAt: Date;
}) {
  const surface = use(TranscriptSurfaceContext);
  const chat = use(LiveChatContext);
  const facts = useTaskFacts(sessionId, from);
  const isWorking = facts?.working !== false;
  // A task with no log here has no messages to read yet.
  const messages = useTaskMessages(
    sessionId,
    isWorking && facts?.unstarted !== true,
  );
  const now = useTicking(isWorking);
  const turn = isWorking
    ? turnsOf(messages, {
        isRunning: true,
        sessionId,
      }).at(-1)
    : undefined;
  const card = showsWork && turn ? workCardOf(turn) : undefined;
  const isPageAway = useIsCardAway(card && turn, sessionId);
  const isTaskBeside = useIsTaskBeside(sessionId);
  const isCardAway = isPageAway || isTaskBeside;
  const cardOpens = useCardOpens(card !== undefined && !isCardAway);
  const title = facts?.title ?? name;
  // Nothing arrives on a card that loads already in its state: only a change
  // after the card was first seen, with its task known or starting, does.
  const [seenAs, setSeenAs] = useState<SeenAs | undefined>(() =>
    seenStarting
      ? { hasTitle: seenStarting.hasTitle, working: true }
      : facts && { hasTitle: true, working: facts.working },
  );
  if (!seenAs && facts) {
    setSeenAs({ hasTitle: true, working: facts.working });
  }
  const firstLine = isWorking
    ? (facts?.step ?? "Starting")
    : (facts.ended ?? title ?? "Task");
  // The task's first message comes after the call that started it, so a card
  // seen starting keeps counting from when it came up.
  const workStart = (facts?.startedAt ?? startedAt).getTime();
  const span = isWorking
    ? now -
      (seenStarting
        ? Math.min(seenStarting.at.getTime(), workStart)
        : workStart)
    : facts.ranMs;
  return (
    <TaskCardFace
      badges={
        facts && (
          <Badges
            apps={facts.apps ?? []}
            files={facts.files}
            moreSites={facts.moreSites}
            sites={facts.sites ?? []}
          />
        )
      }
      disabled={facts?.gone === true || facts?.unstarted === true}
      firstLine={firstLine}
      isWorking={isWorking}
      markArrives={!isWorking && seenAs?.working === true}
      nameArrives={title !== undefined && seenAs?.hasTitle === false}
      mark={facts?.gone ? null : <TaskMark standing={taskStanding(facts)} />}
      {...(chat !== undefined && { href: taskHref(sessionId, chat) })}
      onOpen={() => {
        surface?.onOpenTask(sessionId);
      }}
      {...(facts?.stoppable && {
        onStop: () => {
          surface?.onStopTask(sessionId);
        },
      })}
      span={span}
      {...(title !== undefined && { title })}
    >
      {/* No words of the task's start below its card, so the card closes
          rather than going at once. */}
      <AnimatePresence custom initial={false}>
        {card && turn && (
          <CardPresence isAway={isCardAway} key="work-card" opens={cardOpens}>
            <WorkCardView
              card={card}
              isCurrent={turn.phase === "working"}
              sessionId={sessionId}
            />
          </CardPresence>
        )}
      </AnimatePresence>
    </TaskCardFace>
  );
}

/** How a task that is not working stands. */
export type TaskStanding =
  | "continued"
  | "done"
  | "failed"
  | "stopped"
  | "waiting";

export function taskStanding(facts: TaskCardFacts | undefined): TaskStanding {
  return facts?.failed
    ? "failed"
    : facts?.waiting
      ? "waiting"
      : facts?.stopped
        ? "stopped"
        : facts?.handedOn
          ? "continued"
          : "done";
}

/** What a task that is not working wears. Only one that finished wears the check. */
export function TaskMark({ standing }: { standing: TaskStanding }) {
  switch (standing) {
    case "continued": {
      return <ContinuedMark />;
    }
    case "done": {
      return <CheckIcon className="size-4 text-faint-foreground" />;
    }
    case "failed": {
      return <WarningMark />;
    }
    case "stopped": {
      return <StopCircleIcon className="size-4 text-faint-foreground" />;
    }
    case "waiting": {
      return <QuestionIcon className="size-4 text-faint-foreground" />;
    }
  }
}

/** The mark of a card whose task went on in a later card, named on hover. */
function ContinuedMark() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* Over the button's reach, so it answers the pointer. */}
        <span
          aria-label="Continued below"
          className="relative z-10 flex"
          role="img"
        >
          <ArrowDownIcon className="size-4 text-faint-foreground" />
        </span>
      </TooltipTrigger>
      <TooltipContent>Continued below</TooltipContent>
    </Tooltip>
  );
}

/** What a task's card looks like, whether or not the task exists yet. */
function TaskCardFace({
  badges,
  children,
  disabled,
  firstLine,
  href,
  isWorking,
  mark,
  markArrives = false,
  nameArrives = false,
  onOpen,
  onStop,
  span,
  title,
}: {
  badges?: ReactNode;
  children?: ReactNode;
  disabled: boolean;
  firstLine: string;
  /** The task's page, which the card is a link to once the task is known. */
  href?: string;
  isWorking: boolean;
  /** What a finished task wears at the left. */
  mark?: ReactNode;
  /** Whether the mark settles in, taking the working mark's place. */
  markArrives?: boolean;
  /** Whether the name opens into the second line. */
  nameArrives?: boolean;
  onOpen?: () => void;
  onStop?: () => void;
  span: number | undefined;
  /** Absent until the task's name is known. */
  title?: string;
}) {
  // The arrival's layout comes off once it has run, so a long name truncates
  // with the rest of the line.
  const [isNameSettled, setIsNameSettled] = useState(false);
  // A title the first line already says is not said twice.
  const name = title === firstLine ? undefined : title;
  return (
    <div className="flex flex-col">
      <ChatBox className="group/task relative">
        <ChatBoxHead
          // One line alone stands in the middle of the box, whose height is
          // the same with one or two.
          className={cn(!isWorking && !name && "items-center")}
          end={
            <>
              {onStop && (
                // Over the face, whose press reaches across the whole box.
                <button
                  aria-label="Stop this task"
                  className="relative z-10 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 group-hover/task:opacity-100 hover:bg-muted hover:text-foreground"
                  onClick={onStop}
                  type="button"
                >
                  <StopIcon className="size-3.5" weight="fill" />
                </button>
              )}
              {span !== undefined && (
                <span>
                  {isWorking ? formatElapsed(span) : formatDuration(span)}
                </span>
              )}
            </>
          }
          icon={
            isWorking ? (
              <WorkingMark />
            ) : markArrives && mark ? (
              <span className="flex animate-in duration-300 ease-out fade-in-0 zoom-in-75 motion-reduce:animate-none">
                {mark}
              </span>
            ) : (
              mark
            )
          }
          isCentered
          title={
            <TaskButton
              disabled={disabled}
              href={href}
              onOpen={onOpen}
              title={title ?? "Task"}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <RollingText className="min-w-0" rollKey={firstLine}>
                  <span
                    className={cn(
                      "block min-w-0 truncate",
                      isWorking
                        ? "brand-shiny-text"
                        : "font-normal text-foreground",
                    )}
                  >
                    {firstLine}
                    {isWorking && <ShimmerSweep text={firstLine} />}
                  </span>
                </RollingText>
                {/* Over the button's reach, so each icon answers the pointer
                    with what it stands for. */}
                <span className="relative z-10 flex shrink-0 empty:hidden">
                  {badges}
                </span>
              </span>
              {/* Held while the task works, so a name that arrives, or a step
                  that says it, moves nothing. */}
              {(isWorking || name) && (
                <span className="mt-px block h-4 truncate text-xs font-normal text-faint-foreground">
                  {name && (
                    <span
                      className={cn(
                        nameArrives && !isNameSettled && "task-name-arrival",
                      )}
                      onAnimationEnd={() => {
                        setIsNameSettled(true);
                      }}
                    >
                      {name}
                    </span>
                  )}
                </span>
              )}
            </TaskButton>
          }
        />
      </ChatBox>
      {children}
    </div>
  );
}

// Its `after` stretches over the whole box, the positioned ancestor, so a
// press anywhere on the box is the button's.
const TASK_BUTTON =
  "flex min-h-9.25 w-full min-w-0 flex-col justify-center text-left outline-none after:absolute after:inset-0 after:rounded-xl";

/**
 * The card's face as a button: a press opens the task, and with its page
 * known (`href`) it is a link to that page as well (`TaskLinkButton`).
 */
function TaskButton({
  children,
  disabled,
  href,
  onOpen,
  title,
}: {
  children: ReactNode;
  disabled: boolean;
  href: string | undefined;
  onOpen: (() => void) | undefined;
  title: string;
}) {
  if (href === undefined || disabled) {
    return (
      <button
        className={TASK_BUTTON}
        disabled={disabled}
        onClick={onOpen}
        type="button"
      >
        {children}
      </button>
    );
  }
  return (
    <TaskLinkButton href={href} onOpen={onOpen} title={title}>
      {children}
    </TaskLinkButton>
  );
}

/**
 * A task's card face that is a link to the task's page (`useScreenLink`): it
 * opens elsewhere, raises the link's menu and drags as any link does.
 */
function TaskLinkButton({
  children,
  href,
  onOpen,
  title,
}: {
  children: ReactNode;
  href: string;
  onOpen: (() => void) | undefined;
  title: string;
}) {
  const link = useScreenLink(href, { ...(onOpen && { open: onOpen }), title });
  return (
    <button className={TASK_BUTTON} {...link} type="button">
      {children}
    </button>
  );
}
