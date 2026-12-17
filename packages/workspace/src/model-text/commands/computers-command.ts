import { INSTRUMENT_COMMAND } from "./instrument-command";
import { TASK_COMMAND } from "./task-command";

/**
 * The name and one-line summary of the `instrument computers` command, kept
 * apart from the command itself so prompt and note text can name it without
 * importing the workspace machinery the command runs against.
 */
export const COMPUTERS_COMMAND = {
  /** Told with the commands only this computer has, where its flag for tasks on other computers is on. */
  computerLine: `\`${INSTRUMENT_COMMAND.name} computers\` lists the user's other computers with Instrument, and \`${TASK_COMMAND.name} new --on <computer>\` runs a task on one of them. Do that only when the user asks for that computer, or the work needs it (its platform, its apps, its files); everything else runs here.`,
  name: `${INSTRUMENT_COMMAND.name} computers`,
  summary:
    "The user's computers with Instrument: each one's name, kind, whether it is awake, and whether it takes tasks.",
  word: "computers",
} as const;
