import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument printers` command,
 * kept apart from the command itself so prompt text can name it without
 * importing the workspace machinery the command runs against.
 */
export const PRINTERS_COMMAND = {
  description:
    "This computer's printers: `instrument printers list` names them, `instrument printers show [printer]` gives paper sizes, 2-sided printing and the margins it can't print in, `instrument printers preview <file>` writes the PDF it would send and a picture of each page with notes on what prints differently, `instrument printers print <file>` puts up a card, with the same flags, where the user sees the pages and presses Print; your turn ends there and their answer wakes you. `instrument printers jobs` says what has printed. Print only when the user asked for paper, after a preview.",
  /** Told with the commands only this computer has, where it prints. */
  computerLine: `\`${INSTRUMENT_COMMAND.name} printers\` previews a PDF or HTML page as this computer's printer prints it, at true size, and puts up a card for the user to print it: use it for anything the user wants on paper.`,
  name: `${INSTRUMENT_COMMAND.name} printers`,
  summary:
    "This computer's printers: preview a PDF or HTML page as it prints, then put up a card to print it.",
  word: "printers",
} as const;
