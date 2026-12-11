import { INSTRUMENT_COMMAND } from "./instrument-command";
import {
  MOVE_TO_NEW_TAB_GROUP,
  RECENTLY_CLOSED,
  WAIT_CARD_WORDS,
} from "../../lib/screen-words";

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
  description: `What the user sees: the tabs in their windows, pages, files, folders and screens alike, each by its tab_ id, and the tab groups that hold them, each by its group: id; ids are for commands, and a reply names a tab by its title and links a group, or a tab outside its own group, by the \`instrument://group/<id>\` or \`instrument://tab/<id>\` address \`list\` prints. Any tab id works here, in any tab group; \`agent-browser\` drives only the tabs of the group you work in, so to act in another tab, move it there first. \`instrument window list [group]\` lists a group (by its id, its name or its title; by default the group you work in): its title, which its sidebar row shows from the tab it goes by, the name it was given where it has one, whether it is pinned, its project, whether it is on screen and when it was last brought up, each tab with where it stands (the side showing it, or hidden), what it shows and its address, which task is working in each, whether its chat is working, waiting on the user or unread and its latest line, whether a page uses the microphone or camera or can't connect, whether a task's tab stopped before finishing, what the user sees, and the other groups there are; \`list --all\` lists every window's groups and their tabs. \`instrument window read <id>\` prints the text of the page in a tab, as the user sees it, signed in where they are. \`instrument window look\` shows you a picture of the window as they see it, for what only seeing it answers (how something looks, where a control is, what they mean by "this button"); it is the chat's, only while answering a message they just sent, and what you can't read is gray. When they ask how something looks or what is on their screen (a color, a size or zoom, a card, a warning), look before saying you can't see it. Changing the window is the chat's: \`instrument window show <url, path or app address>...\` opens each in a tab of its own, never in place of you, printing the tab's id, which \`agent-browser tab\` takes, and where it landed: which side and whether it covers you; in a group on screen, while the user is working on the side it would open on, or in a tab covering you, it opens nothing and says so, and \`--behind\` opens it there anyway, hidden behind their tab (one address goes to a free tab of the group on its site and account instead, unless \`--new\`), or \`--front\` over it; \`--group <group>\` opens it in that group instead, the window staying where it is; \`instrument window show <tab id>\` makes a tab the one its side shows in its own group, the window staying on the group the user is in, and brings nothing up over a tab the user is working in unless \`--front\`; \`instrument window show <url, path or app address> --in <id>\` shows something else in a tab; \`instrument window back <id>\` and \`forward <id>\` step a tab as its Back and Forward buttons do, through its page's own history and then the pages and screens it showed; \`instrument window close <id>...\` closes tabs, or a whole group by its id; the user can bring back from ${RECENTLY_CLOSED} what was theirs or a pinned group, not an agent's tab they never used, and chats in it go on working; \`--in\`, \`back\`, \`forward\`, \`close\` and a \`move\` or \`group\` out of its group leave the tab the user is working in as it is and say so, unless \`--anyway\`; \`instrument window wait <id> --title '<what to do, a few words>' --reason '<why, one short sentence>'\` hands them a page you opened for what only they can do there (sign in, prove they are a person): its side shows it unless the user is working in another tab there, a card shows your title and reason with ${WAIT_CARD_WORDS.done} and ${WAIT_CARD_WORDS.skip}, your turn ends, and their answer wakes you. \`instrument window group <tab id>...\` makes a new tab group of tabs, and \`instrument window move <tab id>... --group <group>\` moves tabs into one, each as the user's own ${MOVE_TO_NEW_TAB_GROUP} or drag does; \`move\` with \`--side left\` or \`--side right\` puts tabs on a side, beside the rest of their group, and with \`--before <tab id>\` or \`--after <tab id>\` beside a tab in its strip; \`instrument window join [group]\` makes a split group's sides one. \`instrument window new <tab id>...\` (or \`<group>\`) puts them in a new window, only when the message you are answering asks for a new window: nothing else is a reason to open one, and it is refused in a turn the user did not start. \`instrument window pin <group>...\` and \`unpin <group>...\` change a group's pin. \`instrument window name <group> '<name>'\` names a group for what its work is for, in the user's words ("Best running shoes", "Side panel"), never what a tab already shows (a site, a file's name); the name shows under its row's title, except on a group with a chat in it, whose row goes by the chat's title alone, and a later \`--group <name>\` or a link naming it opens into that group, so name one only when the user asks, when work will come to it in rounds, or to keep adding to a group under the name it has; \`--clear\` takes a name off. \`instrument window project <project> <group>...\` puts groups under a project in the sidebar, pinning the project there, and \`none\` takes them out; it files no chat. \`instrument window place <group> --before <group>\` (or \`--after\`) moves it in the sidebar. \`instrument window history [--closed] [--site <site>] [--limit N]\` lists the window's History, newest first, what was closed by the id \`instrument window restore <id>\` takes to reopen it where it was, brought up as the user's own restore does in a turn they started, else with the window staying on the group they are in, and with \`--site\` only the pages the user visited on that site. \`instrument window sites [--all]\` lists the sites the browser has cookies or site data for, with their visits and the apps set up on each. A path is a file or folder you can read; an app address is the \`instrument://\` address \`list\` prints for a chat, an app, a task or a built-in page, the one replies link it by. It opens nothing in the user's own applications and downloads nothing.`,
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
