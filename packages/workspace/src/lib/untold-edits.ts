import { AGENT_DECIDE_LANGUAGE } from "../constants";
import { type FoldedTick } from "../schemas/checklist-tick";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { checklistTicksSinceTold } from "./checklist-ticks";

type EditedMessage = SessionMessageDataPart.EditedMessage;

/** What the person changed in the chat's replies that the agent has yet to be told. */
export interface UntoldEdits {
  /** Message cards edited in place, each as it now reads. */
  cards: EditedMessage[];
  /** Cards a button press already took as they now read, however far back the press is. */
  taken: EditedMessage["card"][];
  /**
   * Checklist items ticked or unticked, each as it now stands. Those in a reply
   * with a list to answer are left out, since its own button sends them; a
   * message typed instead still tells the agent of them.
   */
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

const LIST_TO_ANSWER = new RegExp(
  `^[ \\t]*\`{3,}${AGENT_DECIDE_LANGUAGE}\\b`,
  "m",
);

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
  const pressed = new Map<string, string>();
  const withListToAnswer = new Set<string>();
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === "text" && LIST_TO_ANSWER.test(part.text)) {
        withListToAnswer.add(part.metadata.id);
      }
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
        if (part.type !== "data-viewContext") {
          pressed.set(cardKey(each.card), wordsOf(each));
        }
      }
    }
  }
  return {
    cards: cardEdits.filter(
      (edited) => told.get(cardKey(edited.card)) !== wordsOf(edited),
    ),
    taken: cardEdits.flatMap((edited) =>
      pressed.get(cardKey(edited.card)) === wordsOf(edited)
        ? [edited.card]
        : [],
    ),
    ticks: (checklistTicksSinceTold({ messages, ticks })?.items ?? []).filter(
      ({ part }) => !withListToAnswer.has(part),
    ),
  };
}
