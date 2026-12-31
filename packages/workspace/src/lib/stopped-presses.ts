import { STOPPED_TOOL_CALL_ERROR_TEXT } from "../constants";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";
import { isToolPart } from "./is-tool-part";
import { messagesDoneOf } from "./message-card-sends";

type PressedCard = SessionMessageDataPart.MessageSendDataPart["card"];

interface StoppedPress {
  action: string;
  /** The cards it was for that the agent had not marked done. */
  cards: PressedCard[];
  part: SessionMessagePart.DataPart;
}

const cardKey = ({ fence, partId }: { fence: number; partId: string }) =>
  `${partId}:${String(fence)}`;

/** Whether the person stopped the turn this reply was the last of. */
function wasStoppedByPerson(reply: SessionMessage.WithParts): boolean {
  if (reply.role !== "assistant") {
    return false;
  }
  const { error } = reply.metadata;
  return (
    (error?.kind === "aborted" && error.reason === "manual") ||
    // Stopped while a call ran, which the call records and the reply doesn't.
    reply.parts.some(
      (part) =>
        isToolPart(part) &&
        part.state === "output-error" &&
        part.errorText === STOPPED_TOOL_CALL_ERROR_TEXT &&
        part.metadata.stoppedBy !== "agent",
    )
  );
}

/**
 * The presses of a message card's button the person stopped before the agent
 * had done them, each under the user message that came next, which is where
 * the agent is told. One pressed again in that message is left out, and so is
 * one whose turn was tried again and ended on its own.
 */
export function stoppedPresses(
  messages: readonly SessionMessage.WithParts[],
): ReadonlyMap<StoreId.Message, StoppedPress> {
  const found = new Map<StoreId.Message, StoppedPress>();
  let press: (StoppedPress & { asked: StoreId.Message }) | undefined;
  let reply: SessionMessage.WithParts | undefined;
  for (const message of messages) {
    if (message.role === "assistant") {
      reply = message;
      continue;
    }
    if (message.role !== "user") {
      continue;
    }
    const next = pressIn(message);
    if (press && reply && wasStoppedByPerson(reply)) {
      const { action, asked, part } = press;
      const over = new Set([
        ...doneFor(messages, asked),
        ...(next?.cards ?? []).map(cardKey),
      ]);
      const cards = press.cards.filter((card) => !over.has(cardKey(card)));
      if (cards.length > 0) {
        found.set(message.id, { action, cards, part });
      }
    }
    press = next && { ...next, asked: message.id };
    reply = undefined;
  }
  return found;
}

function pressIn(message: SessionMessage.WithParts): StoppedPress | undefined {
  for (const part of message.parts) {
    if (part.type === "data-messageAction") {
      return {
        action: part.data.action,
        cards: part.data.messages.map(({ card }) => card),
        part,
      };
    }
    if (part.type === "data-messageSend") {
      return { action: "Send", cards: [part.data.card], part };
    }
  }
  return undefined;
}

/** The cards marked done for the press the message `asked` made. */
function doneFor(
  messages: readonly SessionMessage.WithParts[],
  asked: StoreId.Message,
): string[] {
  return messages.flatMap((message) =>
    message.parts.flatMap((part) =>
      messagesDoneOf(part.metadata)
        .filter((done) => done.asked === asked)
        .map(({ fence }) => cardKey({ fence, partId: part.metadata.id })),
    ),
  );
}
