import { formatDistanceStrict } from "date-fns/formatDistanceStrict";

import { LATE_RUN_MS } from "../../lib/schedule/run-times";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/** How many nudges a run that stopped gets before the app gives up on it. */
export const SCHEDULED_RUN_NUDGES = 4;

/** A run time as the note says it, in the schedule's zone and naming it: "Tue, Dec 8, 8:00 AM CST". */
function when(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    timeZone,
    timeZoneName: "short",
    weekday: "short",
  }).format(new Date(ms));
}

/** The time and how long after `due` it is: "It is now Tue, Dec 8, 7:00 AM CST, so this run is 13 hours late". */
function lateAt(now: Date, due: number, timeZone: string): string {
  return `It is now ${when(now.getTime(), timeZone)}, so this run is ${formatDistanceStrict(now, new Date(due))} late`;
}

const LEAVE_OUT_A_PASSED_JOB =
  "If the job only made sense at its own time, don't do it: say in one line that you left it undone and why.";

/**
 * What a run is told whose first request goes out late, after the note that
 * started it (`scheduledRunModelNote`) was written: said once, after
 * everything stored (`lateRunNoteDue`).
 */
export function lateRunNote({
  due,
  now,
  timeZone,
}: {
  due: number;
  now: Date;
  timeZone: string;
}): string {
  return systemNote`This scheduled run waited before it could begin. ${lateAt(now, due, timeZone)}, most likely because the computer was offline or asleep. ${LEAVE_OUT_A_PASSED_JOB} Otherwise go on with it.`;
}

/**
 * What starts a run of a scheduled chat, as the agent reads it in place of
 * a message: which run, when it was due, what passed by, and that nobody is
 * waiting at the screen. A run that started more than `LATE_RUN_MS` after it
 * was due says how late it is, and leaves out a job only its own time made
 * sense of. Why it is late is not recorded: a sleep or a reply
 * under way in the chat most often, but also low memory, a queue of other
 * runs, or a chat unarchived since. Never a quit,
 * since a run missed while the app was closed starts only when the person
 * asks. One the person started is never late: they want it now. A run that finds the job over ends the schedule itself, since nobody
 * may be there to. A nudge says the run stopped before it finished, and a run
 * whose replies alone a rollover carried says when it started.
 */
export function scheduledRunModelNote(
  {
    by,
    dateOnly,
    due,
    instructions,
    name,
    nudge,
    skipped = [],
    timeZone,
  }: SessionMessageDataPart.ScheduledRunDataPart,
  /** When the run started, which is when its note was written. */
  startedAt: Date,
): string {
  if (dateOnly) {
    return systemNote`A run of this chat's schedule ("${name}") started ${when(startedAt.getTime(), timeZone)}. What you told the user in it:`;
  }
  if (nudge !== undefined) {
    return systemNote`This scheduled run ("${name}") ended without finishing what the schedule is for (nudge ${nudge.toString()} of ${SCHEDULED_RUN_NUDGES.toString()}). Carry on with it, or say why you can't.`;
  }
  const which =
    by === "person"
      ? `The user started a run of this chat's schedule ("${name}") themselves.`
      : `This is the run of this chat's schedule ("${name}") due ${when(due ?? 0, timeZone)}.`;
  const passed =
    skipped.length === 0
      ? ""
      : ` The run${skipped.length === 1 ? "" : "s"} due ${skipped.map((ms) => when(ms, timeZone)).join(", ")} passed without running.`;
  const isLate =
    by === "schedule" &&
    due !== undefined &&
    startedAt.getTime() - due > LATE_RUN_MS;
  const late = isLate
    ? ` ${lateAt(startedAt, due, timeZone)}, most likely because the computer was asleep or this chat was still at work.`
    : "";
  const job = isLate ? `${LEAVE_OUT_A_PASSED_JOB} Otherwise do` : "Do";
  return systemNote`${which}${late}${passed} ${job} what the schedule is for, as if asked again now, and end with what you found. When that leaves later runs nothing to do (what it waited for has come, or is off), stop the schedule in this run and say so; otherwise say nothing of the schedule. The user may not be at the screen: ask with a question card only for what you can't go on without.${instructions === undefined ? "" : `\n\nWhat each run does, as the schedule has it:\n${instructions}`}`;
}
