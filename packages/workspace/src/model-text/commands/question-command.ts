import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument question` command,
 * kept apart from the command itself so prompt text can name it without
 * importing the workspace machinery the command runs against. The note that
 * says a question is still open names it, with the question's id filled in.
 */
export const QUESTION_COMMAND = {
  description:
    "Your question cards: `instrument question withdraw <id>` takes one down unanswered, once what happened since has settled it.",
  name: `${INSTRUMENT_COMMAND.name} question`,
  summary: "Take down a question of yours that no longer needs an answer.",
  word: "question",
} as const;

/** Why a task's `instrument question` does nothing: the cards are the chat's. */
export const QUESTIONS_ARE_THE_CHATS =
  "only the chat asks the user questions, and only it takes one down.";
