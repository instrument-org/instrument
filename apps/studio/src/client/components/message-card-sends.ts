import {
  type MessageCardState,
  type MessageDraft,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { createContext } from "react";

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
      /** Has the next message the person types finish a card's edit form while it is open, until the returned call. */
      onFormOpen?: (finish: FinishCardForm) => () => void;
      press: (pressed: SessionMessageDataPart.MessageActionDataPart) => void;
      /** Where a card stands and the words it shows, once a button on it was pressed or it was marked done. */
      stateOf: (card: {
        fence: number;
        partId: string;
      }) => MessageCardState | undefined;
    }
>(undefined);

/** Closes a card's open edit form as Done does, and returns the card as it then reads; nothing where it changed no words. */
export type FinishCardForm = () =>
  | SessionMessageDataPart.EditedMessage
  | undefined;

/** The edit forms open on a chat's message cards, for a message or an answer on its way to finish. */
export function openCardForms() {
  const forms = new Set<FinishCardForm>();
  return {
    finishAll: () => [...forms].flatMap((finish) => finish() ?? []),
    onFormOpen: (finish: FinishCardForm) => {
      forms.add(finish);
      return () => {
        forms.delete(finish);
      };
    },
  };
}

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
  "bcc" | "body" | "cc" | "from" | "subject" | "to"
>;

/** Whether two versions of a card would send the same thing. */
export function isSameMessage(a: MessageWords, b: MessageWords): boolean {
  return (
    a.body === b.body &&
    a.subject === b.subject &&
    a.from === b.from &&
    a.to === b.to &&
    a.cc === b.cc &&
    a.bcc === b.bcc
  );
}
