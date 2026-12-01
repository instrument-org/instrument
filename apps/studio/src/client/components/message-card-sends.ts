import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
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
