import { FOLDER_VARIABLES as V } from "../../constants";
import { APP_COMMAND } from "../commands/app-command";
import { systemNote } from "../notes/system-note";

/**
 * What the first step of a chat's turn is sent with when the user typed the
 * message it answers: a sentence to them before any work. A note rather than
 * a prompt rule, since it is read where the turn starts, and placed after the
 * cache breakpoints, then said again just before that step on every later
 * request. A task gets none:
 * nobody reads its lines as they come.
 */
export const TURN_NOTE = systemNote`
  Before your first tool call, tell the user in a sentence what you are doing. If no tool is needed, just answer.
`;

/**
 * What a step is sent with when the model ran out of room to write: its reply
 * stops mid-word, and the step that follows is the rest of it. The note says
 * so, because a model handed its own unfinished text with nothing else will
 * either start over or answer as though it had finished.
 */
export const LENGTH_NOTE = systemNote`
  Your last reply was cut off at the output limit, mid-word. Carry on from exactly where it stops, without repeating what is already there and without starting over. Write less at a time.
`;

/**
 * What one step of a turn is sent with once it has done enough to have learned
 * something lasting (`skillNoteDue`): the prompt's own rule to keep it, which
 * models follow when asked but do not recall mid-job. Models follow it
 * literally, so it names where each kind of thing goes and what needs
 * nothing: without that, a read through a connected app's tools came out a
 * skill every time. Read on the steps that come before the reply, so keeping
 * something is part of the turn the user watches.
 */
export const SKILL_NOTE = systemNote`
  Nobody typed anything, and this is no reason to end your turn. If this job had you work out how something of the user's works that the next job on it would otherwise work out again, keep it as part of the job, before your final reply: about a connected app, in its guide (\`${APP_COMMAND.name} guide <slug>\`); a standing fact about the user, as a memory; a way of reading their files or a site that is not an app, as a skill in \`$${V.workspaceSkills}\`. Fix the skill you loaded if it was wrong. A lookup the tools already describe, or a slip of your own you fixed (a typo, a wrong flag, a script error), needs nothing kept. Otherwise carry on with the job.
`;
