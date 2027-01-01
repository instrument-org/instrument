import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument message` command,
 * kept apart from the command itself so prompt text can name it without
 * importing the workspace machinery the command runs against. It is not in
 * the shell's listing of the chat's commands: the note on the message that
 * carries a pressed button names it, with the card filled in.
 */
export const MESSAGE_COMMAND = {
  description:
    "Message cards in your replies: `instrument message done --card <card> --as <what came of it> [--link <url>] [--next <button>]` marks one done once you did what the button the user pressed on it says, or sent it because they said so (`--card last` is the last one you wrote).",
  name: `${INSTRUMENT_COMMAND.name} message`,
  summary:
    "Mark a message card done once you did what its pressed button says.",
  word: "message",
} as const;

/** Why a task's `instrument message done` does nothing: the cards are in the chat's replies. */
export const MESSAGE_CARDS_ARE_THE_CHATS =
  "only the chat marks its message cards done. Say in your report what you did.";
