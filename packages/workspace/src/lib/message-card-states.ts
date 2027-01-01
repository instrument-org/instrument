import { STOPPED_TOOL_CALL_ERROR_TEXT } from "../constants";
import { type FoldedCardEdit } from "../schemas/message-card-edit";
import { type SessionMessage } from "../schemas/session/message";
import { SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { type StoreId } from "../schemas/store-id";
import { isToolPart } from "./is-tool-part";
import { messageAtFence, messagesDoneOf } from "./message-card-sends";
import { promptsSentOf } from "./prompt-card";

type EditedMessage = SessionMessageDataPart.EditedMessage;
type CardPlace = EditedMessage["card"];
type CardWords = Pick<
  EditedMessage,
  "bcc" | "body" | "cc" | "from" | "subject" | "to"
>;

/** What came of one press on a message card. */
interface PressOutcome {
  /** What the agent said it did ("Drafted"), where its mark was for this press. */
  as?: string;
  /** When it said so, until a later mark takes its place. */
  at?: string;
  /** The person's message that pressed it. */
  press: StoreId.Message;
  /** As `MessageCardState.state`, where the press before the last one left it. */
  state: MessageCardState["state"];
}

/** Where a message card stands, once a button on it was pressed or it was marked done. */
export interface MessageCardState {
  /** The button last pressed on it, by its words; none on a card sent because the person asked in words. */
  action?: string;
  card: CardPlace;
  /** The person's message that pressed it. */
  press?: StoreId.Message;
  /** What came of each press on it, oldest first. */
  presses: PressOutcome[];
  /**
   * - `sending`: the agent is on it, for as long as the chat is at work.
   * - `waiting`: the turn that was on it asked the person something.
   * - `over`: that turn ended with the card not marked done.
   * - `stopped`: the person stopped it.
   * - `done`: the agent marked it.
   */
  state: "done" | "over" | "sending" | "stopped" | "waiting";
  /**
   * Whether nothing was sent since the turn that was on it ended or asked, so
   * a chat at work again (Try again, Continue) is on it again.
   */
  resumes: boolean;
  /** What the press took or, on a card marked done, what the agent was last told it says. */
  words: CardWords;
}

/** A press the person's Stop canceled, on the message that tells the agent. */
interface CanceledPress {
  action: string;
  /** The cards it was for that were not marked done. */
  cards: CardPlace[];
  part: SessionMessagePart.DataPart;
}

/** An edit a message is the first to tell the agent of. */
interface ToldCardEdit {
  edited: EditedMessage;
  /** Whether it puts the card back as the agent wrote it. */
  isRevert: boolean;
  part: SessionMessagePart.DataPart;
  /** The button of the press it changes the words of, where one still stands. */
  pressed?: string;
}

/** What one of the person's messages tells the agent of the chat's message cards. */
export interface CardNews {
  canceled: CanceledPress[];
  edits: ToldCardEdit[];
}

interface Press {
  action: string;
  at: Date;
  /** What the card had been marked when it was pressed. */
  done?: { as: string; link?: string | undefined } | undefined;
  id: StoreId.Message;
  part: SessionMessagePart.DataPart;
  words: CardWords;
}

interface TrackedCard {
  card: CardPlace;
  /** Whether the agent has been told of the Stop that `state` says. */
  isCancelTold: boolean;
  mark?: MarkOnCard;
  /** What came of the presses before `press`, oldest first. */
  past: PressOutcome[];
  press?: Press;
  /** The questions the turn on it asked, by the part of each call. */
  questions: Set<string>;
  /** How many user messages there were when `state` last moved. */
  since: number;
  state?: MessageCardState["state"];
  /** What the agent was last told the card says, where that is not what it wrote. */
  told?: CardWords;
  words?: CardWords;
}

interface MarkOnCard {
  as: string;
  asked: StoreId.Message;
  at: string;
  card: CardPlace;
}

export interface MessageCardStates {
  /** The cards pressed or marked done. */
  cards: MessageCardState[];
  /** By the person's message, or the note that woke the chat, that tells it. */
  news: ReadonlyMap<StoreId.Message, CardNews>;
  /** The edits no message has told the agent of, on cards it has yet to act on. */
  untold: (cardEdits: readonly FoldedCardEdit[]) => EditedMessage[];
}

const NO_NEWS: CardNews = { canceled: [], edits: [] };

export const messageCardKey = ({ fence, partId }: CardPlace) =>
  `${partId}:${String(fence)}`;

/**
 * Where each message card of a session stands and what each message tells the
 * agent of them, read from the whole of its history, the times the person
 * stopped it (`stops`), and nothing else: the one reading of a press that the
 * card, the agent's notes and the reply box share.
 *
 * Records are read in the order they happened, so what a message told the
 * agent reads the same however the chat goes on: a card is done from when it
 * was marked, and a Stop cancels what was not done by the next message. The
 * one thing later records decide is a press whose mark a later one took the
 * place of (Drafted, then Sent), which no Stop is said to have canceled.
 */
export function messageCardStates({
  messages,
  stops = [],
}: {
  messages: readonly SessionMessage.WithParts[];
  stops?: readonly Date[] | undefined;
}): MessageCardStates {
  const cards = new Map<string, TrackedCard>();
  const news = new Map<StoreId.Message, CardNews>();
  const place = new Map(messages.map(({ id }, index) => [id, index]));
  const texts = new Map(
    messages.flatMap(({ parts }) =>
      parts.flatMap((part) =>
        part.type === "text"
          ? [[part.metadata.id as string, part.text] as const]
          : [],
      ),
    ),
  );
  const writtenOn = ({ fence, partId }: CardPlace) =>
    messageAtFence(texts.get(partId) ?? "", fence);
  const promptsSent = new Set(
    messages.flatMap(({ parts }) =>
      parts.flatMap(({ metadata }) =>
        promptsSentOf(metadata).map(({ fence }) =>
          messageCardKey({ fence, partId: metadata.id }),
        ),
      ),
    ),
  );
  const isFrom = (asked: StoreId.Message, press: StoreId.Message) => {
    const [a, b] = [place.get(asked), place.get(press)];
    return a === undefined || b === undefined ? asked >= press : a >= b;
  };
  const cardAt = (card: CardPlace): TrackedCard => {
    const key = messageCardKey(card);
    const known = cards.get(key);
    if (known) {
      return known;
    }
    const made: TrackedCard = {
      card: { fence: card.fence, partId: card.partId },
      isCancelTold: false,
      past: [],
      questions: new Set(),
      since: 0,
    };
    cards.set(key, made);
    return made;
  };

  const marks = messages
    .flatMap(({ parts }) =>
      parts.flatMap(({ metadata }) =>
        messagesDoneOf(metadata).map(({ as, asked, at, fence }) => ({
          as,
          asked,
          at,
          card: { fence, partId: metadata.id },
        })),
      ),
    )
    .toSorted((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const stopTimes = [
    ...stops.map((stop) => stop.getTime()),
    ...stopsOnReplies(messages, stops),
  ].toSorted((a, b) => a - b);
  const replaced = pressesMarkedOver(messages, marks);

  let userMessages = 0;
  let nextMark = 0;
  let nextStop = 0;
  const move = (tracked: TrackedCard, state: MessageCardState["state"]) => {
    tracked.state = state;
    tracked.since = userMessages;
  };
  const upTo = (time: number) => {
    for (
      let mark = marks[nextMark];
      mark !== undefined && Date.parse(mark.at) <= time;
      mark = marks[(nextMark += 1)]
    ) {
      const tracked = cardAt(mark.card);
      if (!tracked.press || isFrom(mark.asked, tracked.press.id)) {
        tracked.words = tracked.told ?? writtenOn(mark.card);
        tracked.mark = mark;
        move(tracked, "done");
      }
    }
    for (
      let stop = stopTimes[nextStop];
      stop !== undefined && stop <= time;
      stop = stopTimes[(nextStop += 1)]
    ) {
      for (const tracked of cards.values()) {
        if (
          tracked.press &&
          tracked.state !== "done" &&
          tracked.state !== "stopped"
        ) {
          tracked.isCancelTold = false;
          move(tracked, "stopped");
        }
      }
    }
  };

  for (const message of messages) {
    if (message.role !== "assistant" && message.role !== "user") {
      continue;
    }
    upTo(message.metadata.createdAt.getTime());
    if (message.role === "assistant") {
      hearReply(message);
      continue;
    }
    userMessages += 1;
    const told = hearMessage(message);
    if (told.canceled.length > 0 || told.edits.length > 0) {
      news.set(message.id, told);
    }
  }
  upTo(Number.POSITIVE_INFINITY);

  function hearReply(reply: SessionMessage.Assistant & { parts: Parts }) {
    const { error, finishReason } = reply.metadata;
    const wasStopped = wasStoppedByPerson(reply);
    const asks = reply.parts.flatMap((part) =>
      part.type === "tool-choose" &&
      part.state === "output-available" &&
      "asked" in part.output
        ? [part.metadata.id]
        : [],
    );
    const isTurnOver =
      finishReason !== "tool-calls" &&
      finishReason !== "unknown" &&
      // A message sent to be read at once ended the step, not the work.
      !(error?.kind === "aborted" && error.reason === "superseded");
    for (const tracked of cards.values()) {
      if (
        !wasStopped &&
        tracked.state !== "done" &&
        tracked.state !== undefined &&
        tracked.since === userMessages
      ) {
        tracked.state = "sending";
      }
      if (tracked.state !== "sending") {
        continue;
      }
      for (const ask of asks) {
        tracked.questions.add(ask);
      }
      if (asks.length > 0 || (isTurnOver && tracked.questions.size > 0)) {
        move(tracked, "waiting");
      } else if (isTurnOver) {
        move(tracked, "over");
      }
    }
  }

  function hearMessage({
    id,
    metadata,
    parts,
  }: SessionMessage.UserWithParts): CardNews {
    const presses = parts.flatMap((part) => {
      const press = pressIn(part);
      return press ? [press] : [];
    });
    const pressedNow = new Set(
      presses.flatMap((press) =>
        press.messages.map(({ card }) => messageCardKey(card)),
      ),
    );
    const canceled = hearCancels({ parts, pressedNow });
    for (const { action, messages: pressed, part } of presses) {
      for (const { card, done, ...taken } of pressed) {
        const tracked = cardAt(card);
        const words = withAccount(taken, writtenOn(card));
        if (tracked.press) {
          tracked.past.push(outcomeBefore(tracked.press, tracked, done));
        }
        tracked.press = {
          action,
          at: metadata.createdAt,
          done,
          id,
          part,
          words,
        };
        tracked.told = words;
        tracked.words = words;
        tracked.questions.clear();
        move(tracked, "sending");
      }
    }
    const isTyped = presses.length === 0 && parts.some(isWords);
    for (const tracked of cards.values()) {
      const isAnswered = parts.some(
        (part) =>
          part.type === "data-questionAnswer" &&
          tracked.questions.has(part.data.partId),
      );
      if (
        (isAnswered &&
          tracked.state !== "done" &&
          tracked.state !== "stopped") ||
        (isTyped && tracked.state === "waiting")
      ) {
        tracked.questions.clear();
        move(tracked, "sending");
      }
    }
    return { canceled, edits: hearEdits(parts) };
  }

  function hearCancels({
    parts,
    pressedNow,
  }: {
    parts: Parts;
    pressedNow: ReadonlySet<string>;
  }): CanceledPress[] {
    const takeover = parts.find((part) => part.type === "data-pageTakeover");
    const found = new Map<StoreId.Message, CanceledPress>();
    for (const [key, tracked] of cards) {
      const { card, press, state } = tracked;
      if (!press || state !== "stopped" || tracked.isCancelTold) {
        continue;
      }
      if (takeover) {
        // Taking a page over stops the chat until Continue, which goes on
        // with what it was doing.
        if (
          takeover.data.stage === "returned" ||
          takeover.data.stage === "continued"
        ) {
          move(tracked, "sending");
        }
        continue;
      }
      tracked.isCancelTold = true;
      if (pressedNow.has(key) || replaced.has(`${press.id} ${key}`)) {
        continue;
      }
      const canceled = found.get(press.id) ?? {
        action: press.action,
        cards: [],
        part: press.part,
      };
      canceled.cards.push(card);
      found.set(press.id, canceled);
    }
    return [...found.values()];
  }

  function hearEdits(parts: Parts): ToldCardEdit[] {
    return parts.flatMap((part) =>
      part.type === "data-viewContext"
        ? (part.data.editedMessages ?? []).flatMap((each) => {
            const tracked = cardAt(each.card);
            const written = writtenOn(each.card);
            const edited = withAccount(each, written);
            if (isSame(tracked.told ?? written, edited)) {
              return [];
            }
            tracked.told = edited;
            const { press, state } = tracked;
            return [
              {
                edited,
                isRevert: isSame(written, edited),
                part,
                ...(press &&
                  state !== "done" &&
                  state !== "stopped" && { pressed: press.action }),
              },
            ];
          })
        : [],
    );
  }

  return {
    cards: [...cards.values()].flatMap(
      ({ card, mark, past, press, since, state, words }) =>
        state === undefined || words === undefined
          ? []
          : [
              {
                ...(press && { action: press.action, press: press.id }),
                card,
                presses: press
                  ? [...past, outcomeOf(press, { mark, state })]
                  : [],
                resumes:
                  state !== "done" &&
                  state !== "sending" &&
                  since === userMessages,
                state,
                words: onlyWords(words),
              },
            ],
    ),
    news,
    untold: (cardEdits) =>
      cardEdits.flatMap((edit) => {
        const tracked = cards.get(messageCardKey(edit.card));
        const written = writtenOn(edit.card);
        const now = wordsAsEdited(edit, tracked?.press, written);
        if (
          tracked?.state === "done" ||
          promptsSent.has(messageCardKey(edit.card)) ||
          now === undefined ||
          isSame(tracked?.told ?? written, now)
        ) {
          return [];
        }
        return [now];
      }),
  };
}

function outcomeOf(
  { id }: Press,
  { mark, state = "over" }: Pick<TrackedCard, "mark" | "state">,
): PressOutcome {
  return {
    press: id,
    state,
    // One made for something the person typed since says nothing of the press.
    ...(state === "done" && mark?.asked === id && { as: mark.as, at: mark.at }),
  };
}

/**
 * What came of a press by the time of the next one, which says what the card
 * was marked then: a card keeps only its last mark, so the press's own can be
 * gone from it.
 */
function outcomeBefore(
  press: Press,
  tracked: TrackedCard,
  done: Press["done"],
): PressOutcome {
  const known = outcomeOf(press, tracked);
  return known.state === "done" ||
    !done ||
    (done.as === press.done?.as && done.link === press.done.link)
    ? known
    : { as: done.as, press: press.id, state: "done" };
}

/** What a message tells the agent of the chat's cards, or nothing. */
export function cardNewsOn(
  { news }: Pick<MessageCardStates, "news">,
  message: StoreId.Message,
): CardNews {
  return news.get(message) ?? NO_NEWS;
}

type Parts = readonly SessionMessagePart.Type[];

/** The card as an edit leaves it: one with no words puts it back as the press before it took it, or as the agent wrote it. */
function wordsAsEdited(
  { at, card, words }: FoldedCardEdit,
  press: Press | undefined,
  written: ReturnType<typeof messageAtFence>,
): EditedMessage | undefined {
  if (words) {
    return withAccount({ ...words, card }, written);
  }
  const kind = SessionMessageDataPart.EditedMessageSchema.shape.kind.safeParse(
    written?.kind,
  );
  const back = press && press.at <= at ? press.words : written;
  return back && kind.success
    ? { ...onlyWords(back), card, kind: kind.data }
    : undefined;
}

/**
 * A card's words with the account the agent wrote where they name none: a
 * card's account is only ever changed for another, so a press or an edit with
 * none is from a build that did not read it.
 */
function withAccount<Words extends CardWords>(
  words: Words,
  written: { from?: string } | undefined,
): Words {
  return words.from === undefined && written?.from !== undefined
    ? { ...words, from: written.from }
    : words;
}

function onlyWords({ bcc, body, cc, from, subject, to }: CardWords): CardWords {
  return {
    body,
    ...(subject !== undefined && { subject }),
    ...(from !== undefined && { from }),
    ...(to !== undefined && { to }),
    ...(cc !== undefined && { cc }),
    ...(bcc !== undefined && { bcc }),
  };
}

/** Whether two versions of a card would send the same thing. */
function isSame(a: CardWords | undefined, b: CardWords): boolean {
  return (
    a !== undefined &&
    a.body === b.body &&
    a.subject === b.subject &&
    a.from === b.from &&
    a.to === b.to &&
    a.cc === b.cc &&
    a.bcc === b.bcc
  );
}

function isWords(part: SessionMessagePart.Type): boolean {
  return part.type === "text" && part.text.trim() !== "";
}

/** The button a part presses and the cards it is for, one from before buttons had names included. */
function pressIn(part: SessionMessagePart.Type) {
  return part.type === "data-messageAction"
    ? { ...part.data, part }
    : part.type === "data-messageSend"
      ? { action: "Send", messages: [part.data], part }
      : undefined;
}

/** When the person stopped each reply that says so and that no stop record is of, as in a chat from before those. */
function stopsOnReplies(
  messages: readonly SessionMessage.WithParts[],
  stops: readonly Date[],
): number[] {
  return messages.flatMap((message) => {
    if (message.role !== "assistant" || !wasStoppedByPerson(message)) {
      return [];
    }
    const { createdAt, finishedAt } = message.metadata;
    const at = (finishedAt ?? createdAt).getTime();
    return stops.some(
      (stop) => stop.getTime() >= createdAt.getTime() && stop.getTime() <= at,
    )
      ? []
      : [at];
  });
}

function wasStoppedByPerson({
  metadata: { error },
  parts,
}: SessionMessage.Assistant & { parts: Parts }): boolean {
  return (
    (error?.kind === "aborted" && error.reason === "manual") ||
    // Stopped while a call ran, which the call records and the reply doesn't.
    parts.some(
      (part) =>
        isToolPart(part) &&
        part.state === "output-error" &&
        part.errorText === STOPPED_TOOL_CALL_ERROR_TEXT &&
        part.metadata.stoppedBy !== "agent",
    )
  );
}

/**
 * The presses, each with its card, that were marked done by a mark a later
 * one took the place of: the next press on the card says what this one came
 * to, or the card's mark is for something the person typed, which only a card
 * already done is marked for.
 */
function pressesMarkedOver(
  messages: readonly SessionMessage.WithParts[],
  marks: readonly MarkOnCard[],
): ReadonlySet<string> {
  const found = new Set<string>();
  const last = new Map<string, StoreId.Message[]>();
  for (const message of messages) {
    for (const part of message.parts) {
      for (const { card, done } of pressIn(part)?.messages ?? []) {
        const key = messageCardKey(card);
        const before = last.get(key) ?? [];
        const previous = before.at(-1);
        if (done && previous) {
          found.add(`${previous} ${key}`);
        }
        last.set(key, [...before, message.id]);
      }
    }
  }
  for (const { asked, card } of marks) {
    const key = messageCardKey(card);
    const presses = last.get(key) ?? [];
    const newest = presses.at(-1);
    if (newest && asked > newest && !presses.includes(asked)) {
      found.add(`${newest} ${key}`);
    }
  }
  return found;
}
