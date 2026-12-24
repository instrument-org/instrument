import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

export const CHECK_BEFORE_EFFECTS =
  "Before you do anything with an effect outside this conversation (something sent, posted, bought, moved or deleted), check whether it is already done.";

/**
 * Tells the model that the message it answers was on another computer
 * first, and how far that one got: what it wrote reads as the model's own
 * earlier steps, and some of what it did may not have arrived.
 */
export function movedFromModelNote({
  computer,
  standing,
}: SessionMessageDataPart.MovedFromDataPart) {
  switch (standing) {
    case "finished": {
      return systemNote`
        ${computer} already answered the user's last message, above. The user asked for an answer from this computer too. ${CHECK_BEFORE_EFFECTS}
      `;
    }
    case "stopped": {
      return systemNote`
        The user's last message was being answered on ${computer}, which stopped partway; what it had done is above. The user moved the message to this computer. Carry on from there. ${CHECK_BEFORE_EFFECTS}
      `;
    }
    case "working": {
      return systemNote`
        The user's last message was being answered on ${computer}, and the user moved it to this computer. ${computer} may still be working on it, and what it did last may not be above. ${CHECK_BEFORE_EFFECTS}
      `;
    }
  }
}
