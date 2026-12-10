import {
  type ChatId,
  type MessageDraft,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { atom } from "jotai";
import { createContext } from "react";

/**
 * What a chat's transcript lets a message card in one of its replies do with
 * the agent: send the person's message asking it to send the card, and say
 * whether a card is being sent, from the chat's records on every device.
 * Absent outside a chat's own conversation (a task, a file, a look back),
 * where Send only opens an email elsewhere or shares.
 */
export const MessageCardSendsContext = createContext<
  | undefined
  | {
      isSending: (card: { fence: number; partId: string }) => boolean;
      /** What the person last pressed Send on for a card, which it shows from then on. */
      lastSend: (card: {
        fence: number;
        partId: string;
      }) => SessionMessageDataPart.MessageSendDataPart | undefined;
      send: (messageSend: SessionMessageDataPart.MessageSendDataPart) => void;
    }
>(undefined);

/** One card's key among a chat's, by its reply's part and its place there. */
export function messageCardKey({
  fence,
  partId,
}: {
  fence: number;
  partId: string;
}): string {
  return `${partId}:${String(fence)}`;
}

type EditedMessage = NonNullable<
  SessionMessageDataPart.ViewContextDataPart["editedMessages"]
>[number];

/**
 * Message cards the person edited in place and has not sent, by
 * {@link messageCardKey}, each with its chat. Kept for the window's life
 * alone: Send stores what it sends in the person's message, and an edit
 * left unsent is lost on quit. A message sent in the chat carries the
 * chat's edited cards, so the agent revises from them.
 */
export const messageCardEditsAtom = atom<
  ReadonlyMap<string, EditedMessage & { chatId: ChatId }>
>(new Map());

/** What of a message card the person can edit: its words and who it goes to. */
export type MessageWords = Pick<
  MessageDraft,
  "bcc" | "body" | "cc" | "subject" | "to"
>;

/** Whether two versions of a card would send the same thing. */
export function isSameMessage(a: MessageWords, b: MessageWords): boolean {
  return (
    a.body === b.body &&
    a.subject === b.subject &&
    a.to === b.to &&
    a.cc === b.cc &&
    a.bcc === b.bcc
  );
}
