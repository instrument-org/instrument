import {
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
      /** What the person's last press on a card took, which it shows from then on. */
      lastPress: (card: {
        fence: number;
        partId: string;
      }) => SessionMessageDataPart.MessageSendDataPart | undefined;
      /** Has the next message the person types finish a card's edit form while it is open, until the returned call. */
      onFormOpen?: (finish: FinishCardForm) => () => void;
      press: (pressed: SessionMessageDataPart.MessageActionDataPart) => void;
    }
>(undefined);

/** A card's edit as its form just saved it, with no words where that put the card back as written. */
export interface FinishedCardEdit {
  card: SessionMessageDataPart.EditedMessage["card"];
  words?: Omit<SessionMessageDataPart.EditedMessage, "card">;
}

/** Closes a card's open edit form as Done does; nothing where it changed no words. */
export type FinishCardForm = () => FinishedCardEdit | undefined;

/** The cards a send's finished forms left edited, as the message tells of them. */
export function editsIn(
  finished: readonly FinishedCardEdit[],
): SessionMessageDataPart.EditedMessage[] {
  return finished.flatMap(({ card, words }) =>
    words ? [{ ...words, card }] : [],
  );
}

/** The edit forms open on a chat's message cards, for a message on its way to finish. */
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
