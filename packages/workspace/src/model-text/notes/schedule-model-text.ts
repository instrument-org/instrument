import { runTimeWords } from "../../lib/schedule/run-time-words";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { CHATS_COMMAND } from "../commands/chats-command";
import { systemNote } from "./system-note";

/**
 * Tells the agent the schedule its own chat runs on, which it otherwise knows
 * only from the command that set it, however far back that is. Rendered only
 * when it differs from the last note, so it is said again as each run passes
 * and when the schedule changes. The facts alone change nothing: told only
 * those, an agent leaves a schedule the conversation has outgrown as it was
 * (`evals/cases/schedule-upkeep.ts`), so the note says whose job it is.
 */
export function scheduleModelNote({
  schedule,
}: SessionMessageDataPart.ScheduleDataPart) {
  if (schedule === null) {
    return systemNote`
      This chat has no schedule now.
    `;
  }
  const { name, next, paused, times, timeZone } = schedule;
  const [first, second] = next.map((ms) => runTimeWords(ms, timeZone));
  const runs = paused
    ? "It is paused, so nothing runs until it is resumed."
    : first === undefined
      ? "No run is left."
      : `Next run: ${first}${second === undefined ? ", the last one" : `, then ${second}`}.`;
  return systemNote`
    This chat runs on a schedule: "${name}" (${times}). ${runs}

    Its runs are how you come back to the user on your own. Before you answer each message, work out what you will want to know or do next, and when, and add a run at that time without asking: a recurrenceOverrides entry, titled with what to ask or do then, beside the times the user asked for, which stay even when the subject changes. Then change the name and what each run does instead. A reply that tells the user to check something later, or to tell you later, means a run is missing. Stop it only once nothing is left to follow up. \`${CHATS_COMMAND.name} schedule --help\` says how.
  `;
}
