import { FOLDER_VARIABLES as V } from "../../constants";
import { systemNote } from "../notes/system-note";

/**
 * What the first step of a chat's turn is sent with when the user typed the
 * message it answers: a sentence to them before any work. A note rather than
 * a prompt rule, since it is read where the turn starts, and placed after the
 * cache breakpoints for that one request, never stored. A task gets none:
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
 * What each step is sent with once a turn has done enough to have learned
 * something lasting (`skillNoteDue`): the prompt's own rule to save it as a
 * skill, which models follow when asked but do not recall mid-job. Read on
 * the steps that come before the reply, so a save is part of the turn the
 * user watches and nothing is said when there is nothing to keep.
 */
export const SKILL_NOTE = systemNote`
  If this job has had you learn how something of the user's works (a site's pages and requests, a file format's layout and encoding, a tool's flags), save what you learned as a skill in \`$${V.workspaceSkills}\` before you reply, or fix the skill you loaded. Otherwise carry on.
`;
