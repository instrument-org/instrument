import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { systemNote } from "./system-note";

/**
 * Tells the agent the person stopped it before it had done what a button they
 * pressed on a message card says. The press's own note, earlier in the chat,
 * still reads as an instruction to do it, so without this a later message
 * about something else can have the email sent.
 */
export function stoppedPressModelNote(
  action: string,
  cards: readonly SessionMessageDataPart.MessageSendDataPart["card"][],
): string {
  const named = cards
    .map(({ fence, partId }) => `${partId}:${String(fence)}`)
    .join(", ");
  return systemNote`
    The user pressed "${action}" on your message card (${named}) and then stopped you before it was done, which cancels that press: don't send, post or draft ${cards.length > 1 ? "those messages" : "that message"} now unless they ask for it again, in this message or a later one. What you did before the stop, if anything, still stands.
  `;
}
