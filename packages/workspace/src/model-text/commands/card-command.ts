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
  /** Told with the commands only this computer has, while its run cards flag is on. */
  computerLine: `A step whose moment is the user's ("let me hit go", "I'll say when") you prepare and hand them as a card: \`${INSTRUMENT_COMMAND.name} card run --title '<what tapping does>' --reason '<one line>' --action '<button, a word or two>' '<command>'\`. When there is something to check before saying go (an order, an email, a chart, a list of files), \`--detail\` shows it on the card. Their tap runs it in your shell and wakes you with the output. Not for work they asked you to do now, a choice, words for someone, or a site's human check, which is \`${WINDOW_COMMAND.name} wait\`.`,
  name: `${INSTRUMENT_COMMAND.name} card`,
  summary: "Put up a card the user taps to run a command you prepared.",
  word: "card",
} as const;

/** The run card's button when the agent names none. */
export const RUN_CARD_DEFAULT_ACTION = "Run";

/** What `instrument card run` is for and not for, in its usage. */
export const RUN_CARD_SUMMARY = `Puts up a card with your title and reason, a button named for the action (--action, ${RUN_CARD_DEFAULT_ACTION} when left out) and Not now; your turn ends. The card shows no command. The button runs it in this chat's shell, exactly as your own bash would, and wakes you with its output. Only for a step whose moment is the user's: an order placed, a message sent, a cleanup run when they say. Not for work they asked you to do (do it), a choice between options (\`${TOOL_NAMES.choose}\`), words for someone (a message fence), a question (ask it), or a site's human-verification check: hand them that tab with \`${WINDOW_COMMAND.name} wait\`.`;

export const RUN_CARD_FLAGS = {
  action: `The button's label, a word or two for the action: 'Send', 'Add to cart', 'Delete'. ${RUN_CARD_DEFAULT_ACTION} when left out.`,
  command:
    "The command, as you would run it with bash. It starts in your work folder wherever you put the card up from, so give files elsewhere by full path.",
  detail:
    'What the command acts on, as Markdown the card shows for the user to check before they tap: the items and total of an order, an email\'s recipient and words, the files to delete, or a picture as `![](</full/path.png>)`. Write it from the same data the command uses, so the two match, to a file, and pass `--detail "$(cat detail.md)"`. Leave it out when the title and reason say it all.',
  reason:
    "One line under the title on what the command does: 'Adds the 3 items you picked to your Fresh Basket cart.'",
  title:
    "What tapping the button does, in a few words, as the card's title: 'Add 3 items to your cart'.",
} as const;

/** The call's result once the card is up, naming its button. */
export function runCardAsked(action: string): string {
  return `Nothing ran yet. The user now sees a card ${ABOVE_REPLY_BOX} with your title, your reason, ${action} and Not now. Your turn ends here; their answer wakes you with the output.`;
}

/** A task's refusal: only the chat puts up cards. */
export const RUN_CARD_ROLE_REFUSAL =
  "only the chat puts up a run card. Say in your report what to run.";

/** Where no card can show. */
export const RUN_CARD_NO_CARD = "nobody can answer a card here.";

/** One already up in the chat. */
export const RUN_CARD_ALREADY_UP =
  "a run card is already up in this chat. Wait for the user's answer to it.";

/** One the person said Not now to since they last wrote. */
export const RUN_CARD_DECLINED =
  "the user already chose Not now for this command. Ask them what they want instead.";

/** A detail longer than the card shows. */
export function runCardDetailTooLong(length: number, max: number): string {
  return `the detail is ${length} characters, and a run card shows at most ${max}. Show what the user needs to check, and put the rest in a file they can open.`;
}

/** A command the card can't carry. */
export function runCardTooLong(length: number, max: number): string {
  return `the command is ${length} characters, and a run card takes at most ${max}. Put the steps in a script in your work folder and run that.`;
}
