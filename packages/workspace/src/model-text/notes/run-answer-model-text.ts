import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { RUN_CARD_DEFAULT_ACTION } from "../commands/card-command";
import { systemNote } from "./system-note";

/**
 * The note a run card wakes the chat with: how the command the user tapped
 * the card's button on went, with what it printed after the note, as a
 * command's own output reads; or why it never ran.
 */
export function runAnswerModelNote(
  data: SessionMessageDataPart.RunAnswerDataPart,
): string {
  const { command, title } = data;
  const action = data.action ?? RUN_CARD_DEFAULT_ACTION;
  const printed =
    data.output === undefined || data.output === "" ? "" : `\n${data.output}`;
  const exit =
    data.exitCode === undefined ? "" : ` Exit code ${data.exitCode}.`;
  switch (data.result) {
    case "ran":
      return `${systemNote`The user pressed ${action} on "${title}": \`${command}\` ran in this chat's shell.${exit} Tell them how it went.`}${printed}`;
    case "declined":
      return systemNote`The user chose Not now on "${title}": nothing ran. Leave it unless they ask again.`;
    case "failed":
      return systemNote`The user pressed ${action} on "${title}", but it couldn't start: ${data.message ?? "no reason given"}.`;
    case "stopped":
      return `${systemNote`The user pressed ${action} on "${title}", then pressed Stop before it finished, so it may have partly run.${exit}`}${printed}`;
    case "timed-out":
      return `${systemNote`The user pressed ${action} on "${title}"; it ran past the 10-minute limit and was stopped, so it may have partly run.${exit}`}${printed}`;
    case "interrupted":
      return systemNote`The app quit while "${title}" ran, so it may have partly run. Check what it did before asking to run it again.`;
  }
}
