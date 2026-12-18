import { z } from "zod";

import { SessionMessageDataPart } from "../schemas/session/message-data-part";
import { StoreId } from "../schemas/store-id";
import {
  MESSAGE_FENCE,
  type MessageDraft,
  parseMessage,
} from "./parse-message";

/**
 * A message card the agent sent for the person, once it has: when, the sent
 * message's address where it has one, and the person's message that asked
 * for it. Kept on the reply's text part, under {@link MESSAGES_SENT_KEY} in
 * its metadata, one entry per card by the card's place among the part's
 * message fences, so every device shows the card sent. A build that does not
 * know the key keeps it as it was written.
 */
const MessageSentSchema = z.object({
  asked: StoreId.MessageSchema,
  at: z.iso.datetime({ offset: true }),
  fence: z.number().int().nonnegative(),
  link: z.url().optional(),
});

type MessageSent = z.output<typeof MessageSentSchema>;

export const MESSAGES_SENT_KEY = "messagesSent";

/**
 * The kinds of message the agent can send for the person from a card, as the
 * message-send part names them: each goes somewhere the agent can reach (a
 * mail app, Messages, Slack, a site's form or profile), and the agent asks
 * where when the card doesn't say. A prompt has its own Send.
 */
const AGENT_SENDABLE_KINDS =
  SessionMessageDataPart.MessageSendDataPartSchema.shape.kind.options;

type AgentSendableKind = (typeof AGENT_SENDABLE_KINDS)[number];

/** Whether a message is one the agent can send for the person from its card. */
export function isAgentSendable(
  message: MessageDraft,
): message is MessageDraft & { kind: AgentSendableKind } {
  return (
    message.sender !== "agent" &&
    AGENT_SENDABLE_KINDS.some((kind) => kind === message.kind)
  );
}

/**
 * Where a message with these words is among a reply's message fences,
 * counting every message fence, or nothing when none has them. Two cards
 * with the same words are the first of them.
 */
export function messageFenceOf(text: string, body: string): number | undefined {
  let index = 0;
  for (const match of text.matchAll(MESSAGE_FENCE)) {
    if (parseMessage(match.groups?.body ?? "").body === body) {
      return index;
    }
    index += 1;
  }
  return undefined;
}

/** The message at `fence` among a reply's message fences, or nothing past the last. */
export function messageAtFence(
  text: string,
  fence: number,
): MessageDraft | undefined {
  const match = [...text.matchAll(MESSAGE_FENCE)][fence];
  return match === undefined
    ? undefined
    : parseMessage(match.groups?.body ?? "");
}

/** Every card the agent sent from a reply, as its part's metadata keeps them. */
export function messagesSentOf(
  metadata: Record<string, unknown>,
): MessageSent[] {
  const parsed = z
    .array(MessageSentSchema)
    .safeParse(metadata[MESSAGES_SENT_KEY]);
  return parsed.success ? parsed.data : [];
}

/** How the card at `fence` was sent, or nothing while it has not been. */
export function messageSentAt(
  metadata: Record<string, unknown>,
  fence: number,
): MessageSent | undefined {
  return messagesSentOf(metadata).find((sent) => sent.fence === fence);
}
