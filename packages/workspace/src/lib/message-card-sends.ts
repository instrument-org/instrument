import { z } from "zod";

import { SessionMessageDataPart } from "../schemas/session/message-data-part";
import { StoreId } from "../schemas/store-id";
import {
  MESSAGE_FENCE,
  type MessageDraft,
  parseMessage,
} from "./parse-message";

/**
 * A message card whose button the agent did for the person, once it has:
 * `as` says what came of it in a word or a few ("Drafted", "Scheduled for
 * Monday, 9 AM"), with when, the address of what it made where it has one,
 * the button the card then offers where a step is left (`next`, "Send now"
 * after a draft), and the person's message that asked for it, by a press of
 * its button or in words. Kept on the reply's text part,
 * under {@link MESSAGES_DONE_KEY} in its metadata, one entry per card by the
 * card's place among the part's message fences, so every device shows it. A
 * build that does not know the key keeps it as it was written.
 */
const MessageDoneSchema = z.object({
  as: z.string().min(1),
  asked: StoreId.MessageSchema,
  at: z.iso.datetime({ offset: true }),
  fence: z.number().int().nonnegative(),
  link: z.url().optional(),
  next: z.string().min(1).optional(),
});

type MessageDone = z.output<typeof MessageDoneSchema>;

export const MESSAGES_DONE_KEY = "messagesDone";

/** Where replies from before `messagesDone` keep the cards that were sent, which is all a card could be. */
const MESSAGES_SENT_KEY = "messagesSent";
const MessageSentSchema = MessageDoneSchema.omit({ as: true, next: true });

/**
 * The kinds of message the agent can send for the person from a card, as the
 * message-action part names them: each goes somewhere the agent can reach (a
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
  return AGENT_SENDABLE_KINDS.some((kind) => kind === message.kind);
}

/**
 * Where a message is among a reply's message fences, counting every message
 * fence, or nothing when none reads the same. `copy` picks among fences that
 * read alike: 0 is the first of them.
 */
export function messageFenceOf(
  text: string,
  message: MessageDraft,
  copy = 0,
): number | undefined {
  let index = 0;
  let seen = 0;
  for (const match of text.matchAll(MESSAGE_FENCE)) {
    if (isSameDraft(parseMessage(match.groups?.body ?? ""), message)) {
      if (seen === copy) {
        return index;
      }
      seen += 1;
    }
    index += 1;
  }
  return undefined;
}

/** How many message fences in `text` read the same as `message`. */
export function messageCopiesIn(text: string, message: MessageDraft): number {
  let count = 0;
  for (const match of text.matchAll(MESSAGE_FENCE)) {
    if (isSameDraft(parseMessage(match.groups?.body ?? ""), message)) {
      count += 1;
    }
  }
  return count;
}

function isSameDraft(a: MessageDraft, b: MessageDraft): boolean {
  return (
    a.body === b.body &&
    a.kind === b.kind &&
    a.subject === b.subject &&
    a.from === b.from &&
    a.to === b.to &&
    a.cc === b.cc &&
    a.bcc === b.bcc &&
    a.via === b.via
  );
}

/** The message at `fence` among a reply's message fences, or nothing past the last. */
export function messageAtFence(
  text: string,
  fence: number,
): MessageDraft | undefined {
  return messagesInFences(text)[fence];
}

/** Every message of a reply's message fences, in order. */
export function messagesInFences(text: string): MessageDraft[] {
  return [...text.matchAll(MESSAGE_FENCE)].map((match) =>
    parseMessage(match.groups?.body ?? ""),
  );
}

/** Every card of a reply whose button the agent did, as its part's metadata keeps them. */
export function messagesDoneOf(
  metadata: Record<string, unknown>,
): MessageDone[] {
  const done = z
    .array(MessageDoneSchema)
    .safeParse(metadata[MESSAGES_DONE_KEY]);
  const sent = z
    .array(MessageSentSchema)
    .safeParse(metadata[MESSAGES_SENT_KEY]);
  return [
    ...(done.success ? done.data : []),
    ...(sent.success ? sent.data.map((each) => ({ ...each, as: "Sent" })) : []),
  ];
}

/** What came of the button pressed on the card at `fence`, or nothing until the agent has done it. */
export function messageDoneAt(
  metadata: Record<string, unknown>,
  fence: number,
): MessageDone | undefined {
  return messagesDoneOf(metadata).find((done) => done.fence === fence);
}
