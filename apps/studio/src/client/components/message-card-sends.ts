import { dayOfYear, timeOfDay } from "@/client/lib/date-words";
import {
  isAgentSendable,
  MESSAGE_FENCE,
  type MessageCardState,
  type MessageDraft,
  messageSetsIn,
  parseMessage,
  type SessionMessageDataPart,
  type StoreId,
} from "@instrument-org/workspace/client";
import { isSameDay } from "date-fns/isSameDay";
import { createContext } from "react";

import { isSentAlike } from "./reply-blocks/message-edits";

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

/** Where what one press asked for stands, over every card it was for. */
export interface PressState {
  /** What the agent said it did, where it said the same of each card. */
  as?: string;
  /** When it did the last of them, where the records still say. */
  at?: string;
  /** How many of its cards are done. */
  done: number;
  state: MessageCardState["state"];
}

/**
 * Where a press on a message card stands, by the person's message that
 * pressed it. Absent outside a chat's own conversation.
 */
export const CardPressesContext = createContext<
  ((press: StoreId.Message) => PressState) | undefined
>(undefined);

/** The first of these any of a press's cards is in is what the press shows. */
const STATES_FIRST = ["sending", "waiting", "stopped", "over"] as const;

/**
 * Where a press stands, from the chat's cards (`messageCardStates`). A press
 * no card has yet is one on its way to the records, which the chat is on while
 * `isRunning`.
 */
export function pressStateOf(
  cards: readonly MessageCardState[],
  press: StoreId.Message,
  isRunning: boolean,
): PressState {
  const outcomes = cards.flatMap(({ presses, resumes }) =>
    presses.flatMap((outcome, index) => {
      if (outcome.press !== press) {
        return [];
      }
      const isOn =
        isRunning &&
        index === presses.length - 1 &&
        (outcome.state === "sending" || resumes);
      return [
        {
          ...outcome,
          state: isOn
            ? ("sending" as const)
            : outcome.state === "sending"
              ? ("over" as const)
              : outcome.state,
        },
      ];
    }),
  );
  const [first] = outcomes;
  if (!first) {
    return { done: 0, state: isRunning ? "sending" : "over" };
  }
  const done = outcomes.filter(({ state }) => state === "done").length;
  const unfinished = STATES_FIRST.find((state) =>
    outcomes.some((outcome) => outcome.state === state),
  );
  if (unfinished) {
    return { done, state: unfinished };
  }
  const at = outcomes
    .flatMap((outcome) => outcome.at ?? [])
    .toSorted((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
  return {
    done,
    state: "done",
    ...(first.as !== undefined &&
      outcomes.every(({ as }) => as === first.as) && {
        as: first.as,
        ...(at !== undefined && { at }),
      }),
  };
}

/**
 * What came of a card's button and when the agent did it. Words with a time of
 * their own ("Scheduled for Monday, 9 AM") stand alone, since a second time
 * after them would read as part of them.
 */
export function doneWords(as: string, at: Date | string | undefined): string {
  return at === undefined || /\d/.test(as)
    ? as
    : `${as} ${sentTime(new Date(at))}`;
}

/** When a message was sent: its time today, its date before that. */
export function sentTime(at: Date): string {
  const now = new Date();
  return isSameDay(at, now) ? timeOfDay(at) : dayOfYear(at, now);
}

/**
 * The other versions of a card's message in the reply that wrote it, by their
 * places among its message fences: the agent writes messages to send together
 * as a set, so separate cards to one person the same way are a choice of
 * wordings.
 */
export function alternativesOf(text: string, fence: number): number[] {
  const messages = [...text.matchAll(MESSAGE_FENCE)].map((match) =>
    parseMessage(match.groups?.body ?? ""),
  );
  const own = messages[fence];
  const inSets = new Set(
    messageSetsIn(text).flatMap((set) =>
      set.messages.length > 1 ? set.messages.map((each) => each.fence) : [],
    ),
  );
  return own === undefined || inSets.has(fence)
    ? []
    : messages.flatMap((message, place) =>
        place !== fence &&
        !inSets.has(place) &&
        isAgentSendable(message) &&
        isSentAlike(message, own)
          ? [place]
          : [],
      );
}

/** Where a press's cards are drawn under `root`: the card, or the one several share. */
export function cardsDrawnIn(
  root: Element | null | undefined,
  cards: readonly { fence: number; partId: string }[],
): HTMLElement | undefined {
  const [first] = cards;
  if (!root || !first) {
    return undefined;
  }
  const key = CSS.escape(messageCardKey(first));
  const card = root.querySelector<HTMLElement>(`[data-message-card="${key}"]`);
  return (
    (cards.length > 1
      ? card?.closest<HTMLElement>("[data-message-set]")
      : undefined) ??
    card ??
    undefined
  );
}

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
