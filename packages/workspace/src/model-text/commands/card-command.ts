import { ABOVE_REPLY_BOX } from "../../lib/screen-words";
import { TOOL_NAMES } from "../../tools/name";
import { INSTRUMENT_COMMAND } from "./instrument-command";
import { WINDOW_COMMAND } from "./window-command";

/**
 * The name and text of the `instrument card` command, whose `run` puts up a
 * card the user taps to run a command the agent prepared, kept apart from
 * the command so prompt text can name it without importing the workspace
 * machinery the command runs against.
 */
export const CARD_COMMAND = {
  name: `${INSTRUMENT_COMMAND.name} card`,
  summary: "Put up a card the user taps to run a command you prepared.",
  word: "card",
} as const;

/** What `instrument card run` is for and not for, in its usage. */
export const RUN_CARD_SUMMARY = `Puts up a card with a command you prepared and Run or Don't run; your turn ends. Run runs it in this chat's shell, exactly as your own bash would, and wakes you with its output. Only for a step whose moment is the user's: an order placed, a message sent, a cleanup run when they say. Not for work they asked you to do (do it), a choice between options (\`${TOOL_NAMES.choose}\`), words for someone (a message fence), a question (ask it), or a site's human-verification check: hand them that tab with \`${WINDOW_COMMAND.name} wait\`.`;

export const RUN_CARD_FLAGS = {
  command:
    "The command, as you would run it with bash; the card shows it exactly. A file in your work folder it names is shown as it is now, and the run is refused if that file changes.",
  reason:
    "One line under the title on what the command does: 'Adds the 3 items you picked to your Fresh Basket cart.'",
  title:
    "What tapping Run does, in a few words, as the card's title: 'Add 3 items to your cart'.",
} as const;

/** The call's result once the card is up. */
export const RUN_CARD_ASKED = `Nothing ran yet. The user now sees a card ${ABOVE_REPLY_BOX} with this command and Run or Don't run. Your turn ends here; their answer wakes you with the output.`;

/** A task's refusal: only the chat puts up cards. */
export const RUN_CARD_ROLE_REFUSAL =
  "only the chat puts up a run card. Say in your report what to run.";

/** Where no card can show. */
export const RUN_CARD_NO_CARD = "nobody can answer a card here.";

/** One already up in the chat. */
export const RUN_CARD_ALREADY_UP =
  "a run card is already up in this chat. Wait for the user's answer to it.";

/** One the person said Don't run to since they last wrote. */
export const RUN_CARD_DECLINED =
  "the user already chose Don't run for this command. Ask them what they want instead.";

/** A command the card can't carry. */
export function runCardTooLong(length: number, max: number): string {
  return `the command is ${length} characters, and a run card takes at most ${max}. Put the steps in a script in your work folder and run that.`;
}

/** A command that drives the browser while the chat's tab shows a human check. */
export function runCardHumanCheck(tab: string, host: string): string {
  return `the page in tab ${tab} on ${host} asks for a human-verification check, and only the user can get past it. Never put that on a run card: hand them the tab with \`${WINDOW_COMMAND.name} wait ${tab} --title '<what to do>' --reason '<why>'\`.`;
}
