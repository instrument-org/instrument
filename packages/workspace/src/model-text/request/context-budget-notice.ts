import { type ContextBudget } from "../../lib/context-budget";
import { NOTE_TAG } from "../notes/system-note";
import { CONTEXT_PRIVATE } from "./context-rollover-notice";

/**
 * What the agent is told when its context window is running out.
 *
 * The notice is derived from the current budget, and is added again only when
 * its status changes; each one sent is recorded on its reply and said again
 * just before it on every later request. It is appended after the cache
 * breakpoints rather than folded into the prompt, so a number that changes
 * cannot invalidate the cached prefix.
 *
 * The handoff notes file (`agentHandoffNotesPath`) is the answer to "durable
 * where?": it is a real file on disk, kept with the chat's records, and it
 * outlives any single context window. Notes written there are readable by
 * whatever continues the task, which is what makes warning the agent worth
 * doing at all.
 */
export function contextBudgetNotice(
  budget: ContextBudget,
  notesPath: string,
): string | undefined {
  if (budget.status === "ok" || budget.status === "unknown") {
    return undefined;
  }

  const preserve = `Write them to ${notesPath}, which is a real file that outlives this conversation. That exact path is where they will be read back from, so notes anywhere else are notes nobody finds.`;
  const record =
    "Say what a future reader needs in order to pick this up cold: the goal in the user's own terms, the decisions taken and why, what is finished, what is left, and the paths that matter.";

  if (budget.status === "exhausted") {
    return [
      `<${NOTE_TAG}>`,
      `This task has used all ${budget.usable.toLocaleString("en-US")} tokens of context available to it.`,
      "",
      `Write your handoff notes now, before doing anything else. ${preserve}`,
      "",
      record,
      "",
      CONTEXT_PRIVATE,
      `</${NOTE_TAG}>`,
    ].join("\n");
  }

  return [
    `<${NOTE_TAG}>`,
    `About ${budget.remaining.toLocaleString("en-US")} of ${budget.usable.toLocaleString("en-US")} tokens of context remain for this task.`,
    "",
    `There is still room to work, so finish what you are in the middle of rather than stopping to write notes. ${preserve}`,
    "",
    `Write your handoff notes before the room runs out. ${record}`,
    "",
    CONTEXT_PRIVATE,
    `</${NOTE_TAG}>`,
  ].join("\n");
}
