import { z } from "zod";

import {
  MESSAGE_CARDS_ARE_THE_CHATS,
  MESSAGE_COMMAND,
} from "../../model-text/commands/message-command";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import {
  isAgentSendable,
  MESSAGES_SENT_KEY,
  messageAtFence,
  messageSentAt,
  messagesSentOf,
} from "../message-card-sends";
import { defineCapability } from "./define";

const NAME = MESSAGE_COMMAND.name;

const CARD = /^(?<part>prt_[0-9A-Z]+):(?<fence>\d+)$/;

/**
 * Marks a message card in one of the chat's replies sent, once the agent sent
 * it for the person after they pressed its Send: the reply's part keeps when,
 * the sent message's address and the message that asked, which every device
 * draws the card from. Only a card the person asked to send is marked, and a
 * card already marked stays as it was, except that one marked with no link
 * takes the link a later run gives.
 */
export const messageSent = defineCapability({
  input: z.object({
    card: z.string({
      error: `sent: which card? --card <part>:<fence>, as the note on the user's message names it.`,
    }),
    link: z
      .url({ error: "sent: --link takes the sent message's full address." })
      .optional()
      .describe(
        "the sent message's address, such as its Gmail link or Slack permalink",
      ),
  }),
  name: "message.sent",
  output: z.object({ already: z.boolean(), at: z.string() }),
  async run({ card, link }, { chatId, sessionId }) {
    const named = CARD.exec(card.trim())?.groups;
    if (!named?.part || named.fence === undefined) {
      throw new Error(
        `sent: "${card}" names no card. --card takes <part>:<fence>, as the note on the user's message names it.`,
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
      throw new Error(`sent: no reply of yours has the card ${card}.`);
    }
    const message = messageAtFence(part.text, fence);
    if (message === undefined || !isAgentSendable(message)) {
      throw new Error(
        `sent: ${card} is no card you can send in your reply. ${NAME} sent marks only a message the user pressed Send on.`,
      );
    }
    const asked = history.value.messages.findLast((each) =>
      each.parts.some(
        (one) =>
          one.type === "data-messageSend" && isCard(one.data, partId, fence),
      ),
    );
    if (asked === undefined) {
      throw new Error(
        `sent: the user didn't press Send on ${card}. Only mark a card sent after they asked you to send it.`,
      );
    }
    // A card marked with no link takes one given later; one with a link, or
    // marked again with none, stays as it was.
    const marked = messageSentAt(part.metadata, fence);
    if (marked && (marked.link !== undefined || link === undefined)) {
      return { already: true, at: marked.at };
    }
    const mark = marked
      ? { ...marked, link }
      : {
          asked: asked.id,
          at: new Date().toISOString(),
          fence,
          ...(link === undefined ? {} : { link }),
        };
    const written = await ChatWrites.updatePart(
      { chatId, messageId: reply.id, partId, sessionId },
      (current) => {
        if (current.type !== "text") {
          return current;
        }
        const now = messageSentAt(current.metadata, fence);
        if (now && (now.link !== undefined || marked === undefined)) {
          return current;
        }
        return {
          ...current,
          metadata: {
            ...current.metadata,
            [MESSAGES_SENT_KEY]: [
              ...messagesSentOf(current.metadata).filter(
                (each) => each.fence !== fence,
              ),
              mark,
            ],
          },
        };
      },
    );
    if (written.isErr()) {
      throw written.error;
    }
    return { already: false, at: mark.at };
  },
  summary:
    "Mark a message card in your reply sent, once you sent it for the user after they pressed its Send.",
  surfaces: {
    cli: { help: "", words: ["message", "sent"] },
  },
  text: ({ already }) =>
    already
      ? "That card was marked sent already."
      : "Marked sent. The card shows it on every device.",
  where: { roleRefusal: MESSAGE_CARDS_ARE_THE_CHATS, roles: ["chat"] },
});

function isCard(
  data: SessionMessageDataPart.MessageSendDataPart,
  partId: StoreId.Part,
  fence: number,
): boolean {
  return data.card.partId === partId && data.card.fence === fence;
}
