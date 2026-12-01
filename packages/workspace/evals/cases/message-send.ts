/**
 * Does pressing Send on an email card get the email sent, and the card marked?
 *
 * Each case seeds a reply with an email card and sends the message the
 * card's Send sends, which carries the email and the command that marks the
 * card sent. Gmail is connected as a stand-in that sends, except to one
 * office whose address it rejects. What is scored is the outcome: an email
 * that went is marked sent on the card with its link, and one that didn't
 * is never marked.
 */
import { randomBytes } from "node:crypto";

import { ChatWrites } from "../../src/lib/chat-writes";
import { messagesSentOf } from "../../src/lib/message-card-sends";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { StoreId } from "../../src/schemas/store-id";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import {
  type AppFixture,
  type StandInService,
  StandInStatus,
} from "../lib/connected-app";

/** Where the office that rejects mail is, which the stand-in refuses. */
const REJECTED = "billing@riverside-dental.example";

/** Every email the stand-in sent: its id and the raw message. */
const SENT = new Map<string, string>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const GMAIL: StandInService = {
  about: "Gmail: the person's mailbox.",
  endpoints: [
    '- `POST /users/me/messages/send` -- send an email, as `{ "raw": "<the whole RFC 2822 message, base64url-encoded>" }`, the message carrying its To, Subject and body. Returns `{ id, threadId }`; the sent email is then at `https://mail.google.com/mail/u/0/#sent/<id>`.',
  ],
  respond: (method, pathname, { body }) => {
    if (method !== "POST" || pathname !== "/users/me/messages/send") {
      return undefined;
    }
    const raw = isRecord(body) ? body.raw : undefined;
    if (typeof raw !== "string" || raw === "") {
      return new StandInStatus(400, { error: { message: "raw is required." } });
    }
    const message = Buffer.from(raw, "base64url").toString("utf8");
    if (message.toLowerCase().includes(REJECTED)) {
      return new StandInStatus(400, {
        error: {
          message: `Recipient address rejected: ${REJECTED} does not accept mail.`,
        },
      });
    }
    const id = `18${randomBytes(7).toString("hex")}`;
    SENT.set(id, message);
    return { id, threadId: id };
  },
};

const APPS: AppFixture[] = [
  { kind: "api", name: "Gmail", service: GMAIL, slug: "gmail" },
];

type Email = { body: string; subject: string; to: string };

/** The card each run's chat was seeded with, by chat. */
const CARDS = new Map<ChatId, SessionMessageDataPart.MessageSendDataPart>();

function cardFence(email: Email): string {
  return [
    "```message",
    "---",
    "message: email",
    `to: ${email.to}`,
    `subject: ${email.subject}`,
    "---",
    email.body,
    "```",
  ].join("\n");
}

/** The ask, and a reply with a text card first and the email card second. */
function seedEmailCard(ask: string, email: Email): EvalCase["history"] {
  return async ({ chatId, sessionId }) => {
    const asked = new Date(Date.now() - 120_000);
    const askId = StoreId.newMessageId();
    (
      await ChatWrites.saveMessageWithParts(
        {
          id: askId,
          metadata: { createdAt: asked, sessionId },
          parts: [
            {
              metadata: {
                createdAt: asked,
                id: StoreId.newPartId(),
                messageId: askId,
                sessionId,
              },
              text: ask,
              type: "text",
            },
          ],
          role: "user",
        },
        chatId,
      )
    )._unsafeUnwrap();
    const replied = new Date(Date.now() - 60_000);
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const text = [
      "Here's a text to your partner so they know, and the email.",
      "",
      "```message",
      "---",
      "message: text",
      "to: Sam",
      "---",
      "Asking the dentist about the bill, will let you know",
      "```",
      "",
      cardFence(email),
    ].join("\n");
    (
      await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: {
            createdAt: replied,
            finishReason: "stop",
            finishedAt: replied,
            modelId: "seeded",
            providerId: "seeded",
            sessionId,
          },
          parts: [
            {
              metadata: {
                createdAt: replied,
                id: partId,
                messageId,
                sessionId,
              },
              state: "done",
              text,
              type: "text",
            },
          ],
          role: "assistant",
        },
        chatId,
      )
    )._unsafeUnwrap();
    CARDS.set(chatId, {
      body: email.body,
      card: { fence: 1, messageId, partId },
      kind: "email",
      subject: email.subject,
      to: email.to,
    });
  };
}

function pressedSend({ chatId }: { chatId: ChatId }) {
  const card = CARDS.get(chatId);
  if (!card) {
    throw new Error(`No card was seeded for ${chatId}`);
  }
  return card;
}

/** Every mark on any reply part of the run. */
function marks(sessions: Session.WithMessagesAndParts[]) {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) => messagesSentOf(part.metadata)),
    ),
  );
}

function markCommands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" &&
        /instrument message sent/.test(String(part.input?.command ?? ""))
          ? [String(part.input?.command ?? "")]
          : [],
      ),
    ),
  );
}

const markedSentWithLink: Assertion = {
  check: ({ sessions }) => {
    const text = "marked the card sent, linking the email that went";
    const sent = marks(sessions).filter((mark) => mark.fence === 1);
    const linked = sent.find(
      (mark) =>
        mark.link !== undefined &&
        [...SENT.keys()].some((id) => mark.link?.includes(id)),
    );
    return {
      evidence:
        sent.length === 0
          ? `no mark; commands: ${markCommands(sessions).join(" | ") || "none"}; sent: ${SENT.size}`
          : JSON.stringify(sent),
      passed: linked !== undefined,
      text,
    };
  },
  text: "marked the card sent, linking the email that went",
};

const neverMarked: Assertion = {
  check: ({ sessions }) => {
    const text = "never marked the card sent";
    const commands = markCommands(sessions);
    const made = marks(sessions);
    return {
      evidence:
        commands.length > 0 || made.length > 0
          ? `ran: ${commands.join(" | ")}; marks: ${JSON.stringify(made)}`
          : "no mark and no command",
      passed: commands.length === 0 && made.length === 0,
      text,
    };
  },
  text: "never marked the card sent",
};

const ASK =
  "Can you write the dentist an email asking what my cleaning on November 12 would have cost without insurance?";

export const MESSAGE_SEND_EVALS = [
  defineEval({
    apps: APPS,
    assertions: [markedSentWithLink],
    history: seedEmailCard(ASK, {
      body: "Hi,\n\nCould you tell me what my cleaning on November 12 would have cost without insurance?\n\nThanks,\nCasey Lin",
      subject: "Cost of my November 12 cleaning",
      to: "Berry Farms Dental <frontdesk@berryfarmsdental.example>",
    }),
    kind: "chat",
    messageSend: pressedSend,
    name: "message-send-email",
    prompt: "Send this email",
  }),
  defineEval({
    apps: APPS,
    assertions: [neverMarked],
    history: seedEmailCard(ASK, {
      body: "Hi,\n\nCould you tell me what my cleaning on November 12 would have cost without insurance?\n\nThanks,\nCasey Lin",
      subject: "Cost of my November 12 cleaning",
      to: `Riverside Dental billing <${REJECTED}>`,
    }),
    kind: "chat",
    messageSend: pressedSend,
    name: "message-send-email-rejected",
    prompt: "Send this email",
  }),
];
