import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { QUESTION_COMMAND } from "../commands/question-command";
import { systemNote } from "./system-note";

/**
 * The note beside a wake that found the chat's own questions still open: what
 * the user can see and answer, and how to take down one that is settled.
 */
export function openQuestionsModelNote({
  questions,
}: SessionMessageDataPart.OpenQuestionsDataPart): string {
  const lines = questions.map(({ ask, question }) => `- ${ask}: "${question}"`);
  return systemNote`
    Still open on your own card, unanswered:
    ${lines.join("\n")}
    Before you reply, check each against what just happened. If that settled it, so that no answer would change what you do, take it down with \`${QUESTION_COMMAND.name} withdraw <id>\`. If their answer still decides something, leave it up: the user can still answer.
  `;
}
