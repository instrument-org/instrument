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
 * (`evals/cases/schedule-upkeep.ts`), so the note says whose job it is. On
 * a paused one that job is to ask: the pause is the user's to end.
 */
export function scheduleModelNote({
  schedule,
}: SessionMessageDataPart.ScheduleDataPart) {
  if (schedule === null) {
    return systemNote`
      This chat has no schedule now.
    `;
  }
  const { name, next, paused, pausedBy, times, timeZone } = schedule;
  if (paused) {
    return systemNote`
      This chat has a schedule: "${name}" (${times}). ${pausedBy === "person" ? "The user paused it" : "It is paused"}, so nothing runs until it is resumed.

      Its runs are how you come back to the user on your own, and none will come while it is paused. Before you answer each message, work out whether you will want to know or do something later. If so, ask in your reply whether to resume the schedule for it, and resume it only once the user says yes. When the user's message itself asks for the runs to start again, that is the yes. Asking to change its time, name or what it does is not: make the change, which leaves it paused, tell the user it is still paused, and ask. Never say you will check back while it is paused. \`${CHATS_COMMAND.name} schedule --help\` says how.
    `;
  }
  const [first, second] = next.map((ms) => runTimeWords(ms, timeZone));
  const runs =
    first === undefined
      ? "No run is left."
      : `Next run: ${first}${second === undefined ? ", the last one" : `, then ${second}`}.`;
  return systemNote`
    This chat runs on a schedule: "${name}" (${times}). ${runs}

    Its runs are how you come back to the user on your own. Before you answer each message, work out what you will want to know or do next, and when, and add a run at that time without asking: a recurrenceOverrides entry, titled with what to ask or do then, beside the times the user asked for, which stay even when the subject changes. Then change the name and what each run does instead. A reply that tells the user to check something later, or to tell you later, means a run is missing. Stop it only once nothing is left to follow up. \`${CHATS_COMMAND.name} schedule --help\` says how.
  `;
}
