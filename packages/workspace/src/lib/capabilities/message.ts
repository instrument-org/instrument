import { z } from "zod";

import {
  MESSAGE_CARDS_ARE_THE_CHATS,
  MESSAGE_COMMAND,
} from "../../model-text/commands/message-command";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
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
} from "../message-card-sends";
import { defineCapability } from "./define";

const NAME = MESSAGE_COMMAND.name;

const CARD = /^(?<part>prt_[0-9A-Z]+):(?<fence>\d+)$/;

/**
 * Marks a message card in one of the chat's replies done, once the agent did
 * what the button the person pressed on it says: the reply's part keeps what
 * came of it, when, the address of what was made and the message that asked,
 * which every device draws the card from. Only a card the person pressed a
 * button on is marked. A later mark that says something else, as a draft that
 * then went out does, takes the place of the one before; one that says the same
 * only adds a link or a next button where there was none. Several cards that went out as one
 * thing, a thread's, are marked in one run.
 */
export const messageDone = defineCapability({
  input: z.object({
    card: z.string({
      error: `done: which card? --card <part>:<fence>, as the note on the user's message names it.`,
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
    "Mark a message card in your reply done, once you did what the button the user pressed on it says.",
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
  const named = CARD.exec(card)?.groups;
  if (!named?.part || named.fence === undefined) {
    throw new Error(
      `done: "${card}" names no card. --card takes <part>:<fence>, as the note on the user's message names it.`,
    );
  }
  const partId = StoreId.PartSchema.parse(named.part);
  const fence = Number(named.fence);
  const history = await ChatReads.history({ chatId, sessionId });
  if (history.isErr()) {
    throw history.error;
  }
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
      `done: ${card} is no card with a button of yours in your reply. ${NAME} done marks only a message the user pressed a button on.`,
    );
  }
  const asked = history.value.messages.findLast((each) =>
    each.parts.some((one) =>
      cardsOf(one).some((pressed) => isCard(pressed, partId, fence)),
    ),
  );
  if (asked === undefined) {
    throw new Error(
      `done: the user pressed no button on ${card}. Only mark a card done after they pressed one.`,
    );
  }
  const at = new Date().toISOString();
  const markOver = (marked: ReturnType<typeof messageDoneAt>) => {
    if (marked?.as.toLowerCase() !== as.toLowerCase()) {
      return {
        as,
        asked: asked.id,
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
  const marked = messageDoneAt(part.metadata, fence);
  const mark = markOver(marked);
  if (mark === undefined) {
    return { already: true, at: marked?.at ?? at };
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

function isCard(
  data: SessionMessageDataPart.MessageSendDataPart,
  partId: StoreId.Part,
  fence: number,
): boolean {
  return data.card.partId === partId && data.card.fence === fence;
}
