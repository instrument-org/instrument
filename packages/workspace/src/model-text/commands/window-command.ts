import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and description of the `instrument window` command, kept apart
 * from the command itself so prompt text can name it without importing the
 * workspace machinery the command runs against.
 *
 * The description is the same in a chat's shell and a task's, since a tool
 * definition is part of the prefix a provider caches; it says which forms are
 * the chat's.
 */
export const WINDOW_COMMAND = {
  description: `What the user sees: the tabs in their windows (\`tab_\` ids) and the tab groups that hold them (\`group:\` ids). \`list [group]\` (\`--all\` for every window), \`read <tab>\` for a page's text as the user sees it, signed in, \`history\`, \`sites\`, and \`look\` for a picture of their window, the chat's while answering a message they just sent: when they ask how something on screen looks (a color, a size or zoom, a card, a warning), look before saying you can't see it. Changing the window is the chat's: \`show <url, path or app address | tab>\`, \`close\`, \`back\`, \`forward\`, \`group\`, \`move\`, \`join\`, \`name\`, \`pin\`, \`project\`, \`place\`, \`restore\`, \`new\` (only when the message you are answering asks for a new window), and \`wait <tab> --title '<what to do>' --reason '<why>'\` to hand the user a page for what only they can do (sign in, prove they are a person), ending your turn until they answer. \`agent-browser\` drives only your own group's tabs: move a tab there to act in it. \`instrument window help\` gives each one's usage.`,
  name: `${INSTRUMENT_COMMAND.name} window`,
  summary:
    "What the user sees: list, show, read and close the tabs and tab groups in their windows, or ask for one of theirs.",
  word: "window",
} as const;

/**
 * Why a task's `instrument window` changes nothing: the window is what the
 * person sees, and only the chat they talk to arranges it.
 */
export const WAITING_IS_THE_CHATS =
  "only the chat hands the user a page. End your last message with a needs fence naming the tab and what the user has to do there (sign in, prove they are a person); the chat asks them and sends you on.";

export const LOOKING_IS_THE_CHATS =
  "only the chat looks at the user's window, while it answers them. Say in your report what you would need to know about it.";

export const WINDOW_IS_THE_CHATS =
  "only the chat changes the window. To open a page to work in, use `agent-browser tab new <url>`; say in your report what the chat should show.";

/** Why a turn the person did not start opens no window, whatever it was asked before. */
export const NEW_WINDOW_IS_THE_USERS =
  "a new window opens only in a turn the user started, when their message asks for one, and something else has woken you since theirs. Leave the window as it is.";
