import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument projects` command,
 * kept apart from the command itself so prompt text can name it without
 * importing the workspace machinery the command runs against.
 */
export const PROJECTS_COMMAND = {
  description:
    "The user's projects: `list`, `create`, `set` (name, icon, color, about line), `add-folder`, `remove-folder`, `instructions` (its AGENTS.md), `icons`, and `retire` to delete one, which the user can undo (`unretire`).",
  name: `${INSTRUMENT_COMMAND.name} projects`,
  summary:
    "The user's projects: list, create, rename, mark, give folders and instructions to, and delete them.",
  word: "projects",
} as const;

/** Why a task's `instrument projects set` does nothing: the chat changes them, from what the task reports. */
export const PROJECTS_ARE_THE_CHATS =
  "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.";
