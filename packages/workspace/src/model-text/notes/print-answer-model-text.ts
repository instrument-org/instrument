import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/**
 * The note the print card wakes the chat with: what printed and with which
 * settings, naming what the person changed on the card, so the agent's
 * report says what came out rather than what it asked for.
 */
export function printAnswerModelNote(
  data: SessionMessageDataPart.PrintAnswerDataPart,
): string {
  const { file } = data;
  const changed =
    data.changed && data.changed.length > 0
      ? ` The user changed it on the card before printing: ${data.changed.join(", ")}.`
      : "";
  switch (data.result) {
    case "printed":
      return systemNote`The user pressed Print: ${file} printed (${data.settings ?? "the settings you asked for"}).${changed} Tell them what came out.`;
    case "in-dialog":
      return systemNote`The user printed ${file} from the system Print dialog, with settings of their own you don't know.`;
    case "declined":
      return systemNote`The user chose Don't print for ${file}: nothing printed. Leave it unless they ask again.`;
    case "canceled":
      return systemNote`Printing ${file} was canceled while it printed${data.job ? ` (job ${data.job})` : ""}; some pages may have come out.`;
    case "interrupted":
      return systemNote`The app quit while sending ${file} to the printer, so it may or may not have printed. Ask the user to check the printer; don't print it again unless they ask.`;
    case "failed":
      return systemNote`Printing ${file} failed: ${data.message ?? "the printer gave no reason"}.`;
  }
}
