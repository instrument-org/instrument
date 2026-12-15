import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument bookmarks` command,
 * kept apart from the command itself so prompt text can name it without
 * importing the workspace machinery the command runs against.
 */
export const BOOKMARKS_COMMAND = {
  description:
    "The user's bookmarks: `list [words]`; the chat alone changes them with `add <url or path> [title]`, `move`, `rename`, `address`, `new-folder` and `remove`, shown on a card with Undo.",
  name: `${INSTRUMENT_COMMAND.name} bookmarks`,
  summary: "The user's bookmarks: list, add, move, rename and remove them.",
  word: "bookmarks",
} as const;

/** Why a task's change to the bookmarks does nothing: the chat changes them, from what the task reports. */
export const BOOKMARKS_ARE_THE_CHATS =
  "only the chat changes the user's bookmarks. Say in your report what the chat should change.";

/** Why a change made outside a reply, by a program still running after one, does nothing: no card would show it. */
export const BOOKMARKS_NEED_A_TURN =
  "bookmarks change only while you are working on a reply, whose card shows the change with Undo. Nothing changed. Run it again in this turn.";

/**
 * How long an ask about the bookmarks waits for the app to have read them,
 * which right after a restart can take most of a minute on a synced folder,
 * before it answers `BOOKMARKS_NOT_READ`.
 */
export const BOOKMARKS_READ_WAIT_MS: number = 10_000;

/** Why a bookmarks command did nothing: the app had not read them yet, so what it holds says nothing of what is kept. */
export const BOOKMARKS_NOT_READ =
  "the app is still reading the bookmarks from the workspace folder, so nothing was read or changed. Try again in a minute.";
