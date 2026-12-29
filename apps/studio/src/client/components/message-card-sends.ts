import {
  type MessageDraft,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { createContext } from "react";

/** What a press on a card took: the card's words then, and the button's where the record has them. */
export type PressedMessage = SessionMessageDataPart.MessageSendDataPart &
  Partial<Pick<SessionMessageDataPart.MessageActionDataPart, "action">>;

/**
 * What a chat's transcript lets a message card in one of its replies do with
 * the agent: send the person's message asking it to do what a button on the
 * card says, and say which button it is doing, from the chat's records on
 * every device. Absent outside a chat's own conversation (a task, a file, a
 * look back), where Send only opens an email elsewhere or shares.
 */
export const MessageCardSendsContext = createContext<
  | undefined
  | {
      /** The words of the card's button the agent is doing now, or nothing. */
      doing: (card: { fence: number; partId: string }) => string | undefined;
      /** What the person's last press on a card took, which it shows from then on. */
      lastPress: (card: {
        fence: number;
        partId: string;
      }) => PressedMessage | undefined;
      press: (pressed: SessionMessageDataPart.MessageActionDataPart) => void;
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
