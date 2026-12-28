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

/**
 * What starts a run of a scheduled chat, as the agent reads it in place of
 * a message: which run, when it was due, what passed by, and that nobody is
 * waiting at the screen. A nudge says the run stopped before it finished.
 */
export function scheduledRunModelNote({
  by,
  due,
  instructions,
  name,
  nudge,
  skipped = [],
  timeZone,
}: SessionMessageDataPart.ScheduledRunDataPart): string {
  if (nudge !== undefined) {
    return systemNote`This scheduled run ("${name}") ended without finishing what the schedule is for (nudge ${nudge.toString()} of ${SCHEDULED_RUN_NUDGES.toString()}). Carry on with it, or say plainly why you can't.`;
  }
  const which =
    by === "person"
      ? `The user started a run of this chat's schedule ("${name}") themselves.`
      : `This is the run of this chat's schedule ("${name}") due ${when(due ?? 0, timeZone)}.`;
  const passed =
    skipped.length === 0
      ? ""
      : ` The run${skipped.length === 1 ? "" : "s"} due ${skipped.map((ms) => when(ms, timeZone)).join(", ")} ${skipped.length === 1 ? "was" : "were"} skipped because the run before was still going.`;
  return systemNote`${which}${passed} Do what the schedule is for, as if asked again now, and end with what you found. The user may not be at the screen: ask with a question card only for what you can't go on without.${instructions === undefined ? "" : `\n\nWhat each run does, as the schedule has it:\n${instructions}`}`;
}
