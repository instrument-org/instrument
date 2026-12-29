import { type FoldedTick } from "../schemas/checklist-tick";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { checklistTicksSinceTold } from "./checklist-ticks";

type EditedMessage = SessionMessageDataPart.EditedMessage;

/** What the person changed in the chat's replies that the agent has yet to be told. */
export interface UntoldEdits {
  /** Message cards edited in place, each as it now reads. */
  cards: EditedMessage[];
  /** Checklist items ticked or unticked, each as it now stands. */
  ticks: SessionMessageDataPart.ChecklistTicksDataPart["items"];
}

const cardKey = ({ fence, partId }: EditedMessage["card"]) =>
  `${partId}:${String(fence)}`;

const wordsOf = ({
  bcc,
  body,
  cc,
  subject,
  to,
}: Pick<EditedMessage, "bcc" | "body" | "cc" | "subject" | "to">) =>
  JSON.stringify([to, cc, bcc, subject, body]);

/**
 * The edits a next message is the first to tell the agent of, read from the
 * whole of the session's history: a card it was told of, or that a button
 * press carried, counts again only once its words change.
 */
export function untoldEdits({
  cardEdits,
  messages,
  ticks,
}: {
  cardEdits: readonly EditedMessage[];
  messages: readonly SessionMessage.WithParts[];
  ticks: readonly FoldedTick[];
}): UntoldEdits {
  const told = new Map<string, string>();
  for (const message of messages) {
    for (const part of message.parts) {
      const cards =
        part.type === "data-viewContext"
          ? (part.data.editedMessages ?? [])
          : part.type === "data-messageAction"
            ? part.data.messages
            : part.type === "data-messageSend"
              ? [part.data]
              : [];
      for (const each of cards) {
        told.set(cardKey(each.card), wordsOf(each));
      }
    }
  }
  return {
    cards: cardEdits.filter(
      (edited) => told.get(cardKey(edited.card)) !== wordsOf(edited),
    ),
    ticks: checklistTicksSinceTold({ messages, ticks })?.items ?? [],
  };
}
