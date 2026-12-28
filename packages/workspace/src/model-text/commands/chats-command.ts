import { CHAT_VARIABLE, FOLDER_VARIABLES } from "../../constants";
import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument chats` command, kept
 * apart from the command itself so prompt text can name it without importing
 * the workspace machinery the command runs against.
 */
export const CHATS_COMMAND = {
  description: `The user's chats: \`history [words]\`, earlier chats with a line per turn, narrowed to the ones with every word; organized by the chat alone: \`list\` (\`--unread --waiting\` for what needs the user, \`--working\`), \`new\` for work the user asked to have as a chat of its own, \`send\` to tell a chat that is working or open something its work needs, \`rename\`, \`archive\`, \`unarchive\`, \`star\`, \`unstar\`, \`project\`, \`mark-read\`, \`mark-unread\`, and \`stop\` for other chats the user asked to stop. This chat is \`$${CHAT_VARIABLE}\`. Bookmark one with \`instrument bookmarks add instrument://chat/<id> <title>\`.`,
  name: `${INSTRUMENT_COMMAND.name} chats`,
  summary:
    "The user's chats: their history turn by turn, which need them, and start, message, rename, archive, star, file, mark read or stop them.",
  word: "chats",
} as const;

/** The chat's own records, as its shell spells the folder. */
export const OWN_RECORD_FOLDER = `"$${FOLDER_VARIABLES.chats}/$${CHAT_VARIABLE}"`;

/** What `chats history` ends with, so a search that finds nothing is not read as nothing kept. */
export const THIS_CHAT_LEFT_OUT = `This chat is not in the list. Everything said and done in it, what each command printed included, is in ${OWN_RECORD_FOLDER}.`;

/** Why a task's `instrument chats` does nothing: the chat organizes, from what the task reports. */
export const CHATS_ARE_THE_CHATS =
  "only the chat organizes the user's chats. Say in your report what the chat should start, schedule, tell another chat, rename, archive, star, file, bookmark, mark read or stop.";
