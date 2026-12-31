import { z } from "zod";

import {
  MESSAGE_CARDS_ARE_THE_CHATS,
  MESSAGE_COMMAND,
} from "../../model-text/commands/message-command";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type ChatId } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import {
  isAgentSendable,
  MESSAGES_DONE_KEY,
  messageAtFence,
  messageDoneAt,
  messagesDoneOf,
  messagesInFences,
} from "../message-card-sends";
import { defineCapability } from "./define";

const NAME = MESSAGE_COMMAND.name;

/** Names the last card the agent wrote, whose id only a note on a press or an edit says. */
const LAST_CARD = "last";

const CARD = /^(?<part>prt_[0-9A-Z]+):(?<fence>\d+)$/;

/**
 * Marks a message card in one of the chat's replies done, once the agent did
 * what the button the person pressed on it says: the reply's part keeps what
 * came of it, when, the address of what was made and the message that asked,
 * which every device draws the card from. A card sent because the person said
 * so in words, with no press left to do, is marked for the last message they
 * wrote. A later mark that says something else, as a draft that
 * then went out does, takes the place of the one before; one that says the same
 * only adds a link or a next button where there was none. Several cards that went out as one
 * thing, a thread's, are marked in one run.
 */
export const messageDone = defineCapability({
  input: z.object({
    card: z.string({
      error: `done: which card? --card <part>:<fence>, as the note on the user's message names it, or --card ${LAST_CARD} for the last one you wrote.`,
    }),
    as: z
      .string({
        error: `done: what came of it? --as "Drafted", "Sent" or "Scheduled for Monday, 9 AM".`,
      })
      .trim()
      .min(1)
      .max(60)
      .describe("what came of it, in a word or a few, which the card shows"),
    link: z
      .url({ error: "done: --link takes the full address of what you made." })
      .optional()
      .describe(
        "the address of what you made, such as a Gmail draft's or a Slack permalink",
      ),
    next: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .optional()
      .describe(
        'the button the card then offers, where a step is left to the user, such as "Send now" once a draft is saved',
      ),
  }),
  name: "message.done",
  output: z.object({ already: z.boolean(), at: z.string() }),
  async run({ as, card, link, next }, { chatId, sessionId }) {
    const marks = [];
    for (const each of card.split(",")) {
      marks.push(
        await markDone({
          as,
          card: each.trim(),
          chatId,
          link,
          next,
          sessionId,
        }),
      );
    }
    return {
      already: marks.every(({ already }) => already),
      at: marks[0]?.at ?? new Date().toISOString(),
    };
  },
  summary:
    "Mark a message card in your reply done, once you did what the button the user pressed on it says or sent it because they said so.",
  surfaces: {
    cli: { help: "", words: ["message", "done"] },
  },
  text: ({ already }) =>
    already
      ? "That card was marked already."
      : "Marked. The card shows it on every device. When more comes of it, as when a draft is then sent, mark it again with what it is now.",
  where: { roleRefusal: MESSAGE_CARDS_ARE_THE_CHATS, roles: ["chat"] },
});

async function markDone({
  as,
  card,
  chatId,
  link,
  next: offers,
  sessionId,
}: {
  as: string;
  card: string;
  chatId: ChatId;
  link: string | undefined;
  next: string | undefined;
  sessionId: StoreId.Session;
}): Promise<{ already: boolean; at: string }> {
  const history = await ChatReads.history({ chatId, sessionId });
  if (history.isErr()) {
    throw history.error;
  }
  const named = CARD.exec(
    card === LAST_CARD ? lastCard(history.value.messages) : card,
  )?.groups;
  if (!named?.part || named.fence === undefined) {
    throw new Error(
      `done: "${card}" names no card. --card takes <part>:<fence>, as the note on the user's message names it, or ${LAST_CARD}.`,
    );
  }
  const partId = StoreId.PartSchema.parse(named.part);
  const fence = Number(named.fence);
  const reply = history.value.messages.find((message) =>
    message.parts.some((part) => part.metadata.id === partId),
  );
  const part = reply?.parts.find((each) => each.metadata.id === partId);
  if (reply === undefined || part?.type !== "text") {
    throw new Error(`done: no reply of yours has the card ${card}.`);
  }
  const message = messageAtFence(part.text, fence);
  if (message === undefined || !isAgentSendable(message)) {
    throw new Error(
      `done: ${card} is no card with a button of yours in your reply. ${NAME} done marks only a message you can send for the user.`,
    );
  }
  const standing = messageDoneAt(part.metadata, fence);
  const asked = askedFor(history.value.messages, {
    fence,
    markedFor: standing?.asked,
    partId,
  });
  if (asked === undefined) {
    throw new Error(
      `done: the user has not asked for ${card} since you wrote it.`,
    );
  }
  const at = new Date().toISOString();
  const markOver = (marked: ReturnType<typeof messageDoneAt>) => {
    if (marked?.as.toLowerCase() !== as.toLowerCase()) {
      return {
        as,
        asked,
        at,
        fence,
        ...(link && { link }),
        ...(offers && { next: offers }),
      };
    }
    const added = {
      ...(link !== undefined && marked.link === undefined && { link }),
      ...(offers !== undefined &&
        marked.next === undefined && { next: offers }),
    };
    return Object.keys(added).length > 0 ? { ...marked, ...added } : undefined;
  };
  const mark = markOver(standing);
  if (mark === undefined) {
    return { already: true, at: standing?.at ?? at };
  }
  const written = await ChatWrites.updatePart(
    { chatId, messageId: reply.id, partId, sessionId },
    (current) => {
      if (current.type !== "text") {
        return current;
      }
      const next = markOver(messageDoneAt(current.metadata, fence));
      if (next === undefined) {
        return current;
      }
      return {
        ...current,
        metadata: {
          ...current.metadata,
          [MESSAGES_DONE_KEY]: [
            ...messagesDoneOf(current.metadata).filter(
              (each) => each.fence !== fence,
            ),
            next,
          ],
        },
      };
    },
  );
  if (written.isErr()) {
    throw written.error;
  }
  return { already: false, at: mark.at };
}

/**
 * The message a card is marked done for: the last that pressed a button on it,
 * while that is still to do, else the last the person wrote after the card.
 */
function askedFor(
  messages: readonly SessionMessage.WithParts[],
  {
    fence,
    markedFor,
    partId,
  }: { fence: number; markedFor: StoreId.Message | undefined; partId: string },
): StoreId.Message | undefined {
  const isThisCard = (part: SessionMessagePart.Type) =>
    cardsOf(part).some(
      ({ card }) => card.partId === partId && card.fence === fence,
    );
  const place = (id: StoreId.Message | undefined) =>
    messages.findIndex((message) => message.id === id);
  const press = messages.findLast(({ parts }) => parts.some(isThisCard))?.id;
  if (press !== undefined && place(press) > place(markedFor)) {
    return press;
  }
  const wrote = messages.findLast(
    (message) =>
      message.role === "user" &&
      message.parts.some((part) => part.type === "text"),
  )?.id;
  const written = messages.findIndex(({ parts }) =>
    parts.some((part) => part.metadata.id === partId),
  );
  return place(wrote) > written ? wrote : press;
}

/** The last card with a button of the agent's in its replies, or why there is no one card to name. */
function lastCard(messages: readonly SessionMessage.WithParts[]): string {
  for (const message of messages.toReversed()) {
    for (const part of message.role === "assistant"
      ? message.parts.toReversed()
      : []) {
      if (part.type !== "text") {
        continue;
      }
      const cards = messagesInFences(part.text).flatMap((each, fence) =>
        isAgentSendable(each)
          ? [{ id: `${part.metadata.id}:${String(fence)}`, to: each.to }]
          : [],
      );
      const [only, ...rest] = cards;
      if (only && rest.length === 0) {
        return only.id;
      }
      if (only) {
        throw new Error(
          `done: that reply has more than one card. Name yours with --card: ${cards.map(({ id, to }) => (to ? `${id} (to ${to})` : id)).join(", ")}.`,
        );
      }
    }
  }
  throw new Error("done: no reply of yours has a message card.");
}

/** The cards a part's press is for, one from before a press could hold several included. */
function cardsOf(
  part: SessionMessagePart.Type,
): SessionMessageDataPart.MessageSendDataPart[] {
  return part.type === "data-messageAction"
    ? part.data.messages
    : part.type === "data-messageSend"
      ? [part.data]
      : [];
}
