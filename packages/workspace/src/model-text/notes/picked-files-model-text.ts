import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { TOOL_NAMES } from "../../tools/name";

/**
 * The line over the files of a message the person sent by choosing them on
 * a card, in place of the line an upload gets: what they chose on, and that
 * these are copies, so a folder they chose from stays closed.
 */
export function pickedFilesModelLine(
  picked: SessionMessageDataPart.PickedFiles,
): string {
  return picked.card === "pick"
    ? `The user chose these on the card you put up with ${TOOL_NAMES.pickFiles}. Copies of them are at the paths listed below.`
    : "The user chose these files on the folder's card instead of letting you use the folder, which stays closed. Copies of them are at the paths listed below; ask for the folder again only if the work needs more of it.";
}
