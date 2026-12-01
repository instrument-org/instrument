import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument message` command,
 * kept apart from the command itself so prompt text can name it without
 * importing the workspace machinery the command runs against. It is not in
 * the shell's listing of the chat's commands: the note on the message that
 * asks for a send names it, with the card filled in.
 */
export const MESSAGE_COMMAND = {
  description:
    "Message cards in your replies: `instrument message sent --card <card> [--link <url>]` marks one sent once you sent it for the user, after they pressed its Send.",
  name: `${INSTRUMENT_COMMAND.name} message`,
  summary: "Mark a message card sent once you sent it for the user.",
  word: "message",
} as const;

/** Why a task's `instrument message sent` does nothing: the cards are in the chat's replies. */
export const MESSAGE_CARDS_ARE_THE_CHATS =
  "only the chat marks its message cards sent. Say in your report what you sent.";
