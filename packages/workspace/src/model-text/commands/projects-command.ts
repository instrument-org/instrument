import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument projects` command,
 * kept apart from the command itself so prompt text can name it without
 * importing the workspace machinery the command runs against.
 */
export const PROJECTS_COMMAND = {
  description:
    "The user's projects, what `instrument chats project` files a chat under: `instrument projects list` names them with their folder, icon and color; `create` makes one, on a folder already there with --folder; `set` renames one or changes its icon, emoji, color or about line; `add-folder` and `remove-folder` change the other folders its chats reach; `instructions` writes its AGENTS.md; `icons` finds an icon; `retire` deletes one as the app does, which the user can undo, and `unretire` brings it back.",
  name: `${INSTRUMENT_COMMAND.name} projects`,
  summary:
    "The user's projects: list, create, rename, mark, give folders and instructions to, and delete them.",
  word: "projects",
} as const;

/** Why a task's `instrument projects set` does nothing: the chat changes them, from what the task reports. */
export const PROJECTS_ARE_THE_CHATS =
  "only the chat changes the user's projects. Say in your report what the chat should create, rename, mark, give folders or instructions to, or delete.";
