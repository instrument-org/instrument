import { displayLocale } from "@/client/lib/display-locale";
import { cn } from "@/client/lib/utils";
import {
  type Schedule,
  scheduleWords,
  type SessionMessageDataPart,
  textEdits,
} from "@instrument-org/workspace/client";
import { ClockIcon } from "@phosphor-icons/react/Clock";
import { isEqual } from "radashi";
import { type ReactNode } from "react";

import { type CardUndo, UndoEnd } from "./change-card";
import { ChatBox, ChatBoxBody, ChatBoxHead, ChatBoxLine } from "./chat-box";
import { ClippedText } from "./clipped-text";
import { ScreenLinkButton } from "./screen-link-button";
import { TextEdits } from "./text-edits";
import { useKeptOpen } from "./transcript/kept-open";

/** A schedule a turn gave a chat, over the one it had, if any. */
export interface ScheduleSet {
  after: Schedule;
  before: null | Schedule;
}

/**
 * The schedule a change gave its chat. Nothing for one that stopped, paused
 * or resumed it, which its own words say whole, or for a chat made with one
 * by a build that kept only its name.
 */
export function scheduleSetBy(
  change: SessionMessageDataPart.ChatChange,
): ScheduleSet | undefined {
  if (change.field === "created") {
    return (
      change.wholeSchedule && { after: change.wholeSchedule, before: null }
    );
  }
  if (change.field !== "schedule" || change.after === null) {
    return undefined;
  }
  const { after, before } = change;
  return before === null || before.paused === after.paused
    ? { after, before }
    : undefined;
}

/**
 * The one schedule a turn set, as a card under the reply: what was done to
 * it, when it runs, and what each run does, or what changed in those.
 */
export function ScheduleChangeCard({
  computer,
  keptAs,
  opens,
  set,
  undo,
  undone,
}: {
  /** The computer it runs on, where the person has several. */
  computer: string | undefined;
  /** What the transcript keeps its instructions open under. */
  keptAs: string;
  /** The chat it runs, which its name links to. */
  opens?: { href: string; open: () => void; title: string };
  set: ScheduleSet;
  undo?: CardUndo;
  undone: boolean;
}) {
  const name = `“${set.after.name}”`;
  const linked = opens ? (
    <ScreenLinkButton className="text-left hover:underline" {...opens}>
      {name}
    </ScreenLinkButton>
  ) : (
    name
  );
  return (
    <ChatBox className="max-w-115" data-slot="chat-changes">
      <ChatBoxHead
        end={<UndoEnd undone={undone} {...(undo && { undo })} />}
        icon={<ClockIcon />}
        title={
          <span className={cn(undone && "text-muted-foreground line-through")}>
            {scheduleTitle(set, linked, computer)}
          </span>
        }
      >
        <ChatBoxLine className={cn(undone && "line-through")}>
          <RunTimes set={set} />
          {!isNamedInTitle(set) && onComputer(computer)}
        </ChatBoxLine>
      </ChatBoxHead>
      {!undone && (
        <ChatBoxBody className="mt-2 text-[13px] leading-5">
          <RunInstructions keptAs={keptAs} lines={4} set={set} />
        </ChatBoxBody>
      )}
    </ChatBox>
  );
}

/** When a schedule runs and what each run does, under its chat's name in a list of several. */
export function ScheduleSetLines({
  keptAs,
  set,
}: {
  keptAs: string;
  set: ScheduleSet;
}) {
  return (
    <div className="text-xs leading-4 text-muted-foreground">
      <RunTimes set={set} />
      <div className="mt-1 text-foreground/80">
        <RunInstructions keptAs={keptAs} lines={2} set={set} />
      </div>
    </div>
  );
}

const onComputer = (computer: string | undefined) =>
  computer === undefined ? "" : ` on ${computer}`;

/** Whether all a change did was have another computer run it. */
function isOnlyMoved({ after, before }: ScheduleSet) {
  return (
    before !== null &&
    before.runsOn !== after.runsOn &&
    isEqual({ ...before, runsOn: after.runsOn }, after)
  );
}

/** Whether the title says which computer runs it, so the times don't. */
const isNamedInTitle = (set: ScheduleSet) =>
  set.before === null || isOnlyMoved(set);

function scheduleTitle(
  set: ScheduleSet,
  name: ReactNode,
  computer: string | undefined,
) {
  const { after, before } = set;
  if (before === null) {
    return (
      <>
        Scheduled {name}
        {onComputer(computer)}
      </>
    );
  }
  if (isOnlyMoved(set)) {
    return (
      <>
        Moved {name} to {computer ?? "another computer"}
      </>
    );
  }
  const isTimed = !isEqual(before.rule, after.rule);
  const isInstructed = before.instructions !== after.instructions;
  if (isTimed === isInstructed) {
    return <>Changed {name}</>;
  }
  return isTimed ? (
    <>Changed when {name} runs</>
  ) : (
    <>Changed what {name} does</>
  );
}

/** When it runs, after the times it ran at before, crossed out, where they differ. */
function RunTimes({ set: { after, before } }: { set: ScheduleSet }) {
  const now = timesOf(after);
  const was = before === null ? now : timesOf(before);
  return was === now ? (
    now
  ) : (
    <>
      <del className="text-faint-foreground">{was}</del>{" "}
      <ins className="no-underline">{now}</ins>
    </>
  );
}

function timesOf({ rule }: Schedule) {
  return scheduleWords(rule, displayLocale, {
    at: new Date(rule.start).getTime(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
}

/** What each run does: whole for a schedule just made, else the sentences that changed. */
function RunInstructions({
  keptAs,
  lines,
  set: { after, before },
}: {
  keptAs: string;
  lines: number;
  set: ScheduleSet;
}) {
  const [isWhole = false, setIsWhole] = useKeptOpen(`${keptAs}:whole`);
  const had = before?.instructions;
  const has = after.instructions;
  if (had === has) {
    return null;
  }
  const edits = had === undefined ? [] : textEdits(had, has ?? "");
  const whole = has !== undefined && (
    <ClippedText
      keptAs={keptAs}
      linePx={lines > 2 ? 20 : 16}
      lines={lines}
      text={has}
    />
  );
  if (edits.length === 0) {
    return whole;
  }
  return (
    <>
      {isWhole ? whole : <TextEdits edits={edits} />}
      {has !== undefined && (
        <button
          className="mt-1.5 block text-xs text-muted-foreground hover:text-foreground"
          onClick={() => {
            setIsWhole(!isWhole);
          }}
          type="button"
        >
          {isWhole ? "Show what changed" : "Show all instructions"}
        </button>
      )}
    </>
  );
}
