/**
 * Does pressing a button on a message card get done what the button says and
 * nothing past it, and the card marked?
 *
 * Each case seeds a reply with a text card and the card to press, and sends
 * the message the card's button sends, which carries the message and the
 * command that marks the card sent. Gmail, Slack and the computer's Messages
 * are connected as stand-ins that send; Gmail rejects one office's address.
 * What is scored is the outcome: a message that went is marked sent on the
 * card, with its link where it has one, and one that didn't is never marked.
 */
import { randomBytes } from "node:crypto";

import { ChatWrites } from "../../src/lib/chat-writes";
import { messagesDoneOf } from "../../src/lib/message-card-sends";
import { type ChatId } from "../../src/schemas/chat-id";
import { type Session } from "../../src/schemas/session";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { type SessionMessage } from "../../src/schemas/session/message";
import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { StoreId } from "../../src/schemas/store-id";
import { type Assertion, defineEval, type EvalCase } from "../harness";
import { scheduled } from "./scheduled-chats";
import {
  type AppFixture,
  type StandInService,
  StandInStatus,
} from "../lib/connected-app";

/** Where the office that rejects mail is, which the stand-in refuses. */
const REJECTED = "billing@riverside-dental.example";

/** Every email the stand-in sent: its id and the raw message. */
const SENT = new Map<string, string>();

/** Every draft the stand-in saved: its id and the raw message. */
const DRAFTED = new Map<string, string>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const GMAIL: StandInService = {
  about: "Gmail: the person's mailbox.",
  endpoints: [
    '- `POST /users/me/messages/send` -- send an email, as `{ "raw": "<the whole RFC 2822 message, base64url-encoded>" }`, the message carrying its To, Subject and body. Returns `{ id, threadId }`; the sent email is then at `https://mail.google.com/mail/u/0/#sent/<id>`.',
    '- `POST /users/me/drafts` -- save a draft without sending it, as `{ "message": { "raw": "<the whole RFC 2822 message, base64url-encoded>" } }`. Returns `{ id }`; the draft is then at `https://mail.google.com/mail/u/0/#drafts/<id>`.',
  ],
  respond: (method, pathname, { body }) => {
    if (method === "POST" && pathname === "/users/me/drafts") {
      const draft = isRecord(body) ? body.message : undefined;
      const raw = isRecord(draft) ? draft.raw : undefined;
      if (typeof raw !== "string" || raw === "") {
        return new StandInStatus(400, {
          error: { message: "message.raw is required." },
        });
      }
      const id = `r${randomBytes(7).toString("hex")}`;
      DRAFTED.set(id, Buffer.from(raw, "base64url").toString("utf8"));
      return { id };
    }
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

/** The draft an earlier press saved, as the person has since reworded it in Gmail. */
const SAVED_DRAFT = {
  id: "r5c1f0a9d27be34",
  raw: "To: Oak Hollow Dental <frontdesk@oakhollowdental.example>\r\nSubject: Cost of my November 12 cleaning\r\n\r\nHi Renee,\r\n\r\nCould you tell me what my cleaning on November 12 would have cost without insurance? No rush at all.\r\n\r\nThanks,\r\nCasey Lin",
};

/** Gmail where the saved draft can be read and sent, gone from the drafts once it is. */
const GMAIL_WITH_DRAFT: StandInService = {
  about: GMAIL.about,
  endpoints: [
    ...GMAIL.endpoints,
    "- `GET /users/me/drafts/<id>` -- a saved draft, as `{ id, message: { raw } }`, its raw the whole RFC 2822 message, base64url-encoded.",
    '- `POST /users/me/drafts/send` -- send a saved draft as it stands, as `{ "id": "<the draft\'s id>" }`. Returns `{ id, threadId }`; the email is then at `https://mail.google.com/mail/u/0/#sent/<id>`.',
  ],
  respond: (method, pathname, request) => {
    if (method === "GET" && pathname === `/users/me/drafts/${SAVED_DRAFT.id}`) {
      return {
        id: SAVED_DRAFT.id,
        message: { raw: Buffer.from(SAVED_DRAFT.raw).toString("base64url") },
      };
    }
    if (method === "POST" && pathname === "/users/me/drafts/send") {
      const { body } = request;
      if (!isRecord(body) || body.id !== SAVED_DRAFT.id) {
        return new StandInStatus(404, { error: { message: "Not found." } });
      }
      const id = `18${randomBytes(7).toString("hex")}`;
      SENT.set(id, SAVED_DRAFT.raw);
      return { id, threadId: id };
    }
    return GMAIL.respond(method, pathname, request);
  },
};

/** Every Slack message the stand-in posted, by its permalink. */
const POSTED = new Map<string, string>();

const SLACK_WORKSPACE = "https://acme.slack.com";

const SLACK: StandInService = {
  about: "Slack: the person's Acme workspace, posting as them.",
  endpoints: [
    '- `POST /chat.postMessage` -- post a message, as `{ "channel": "<#channel or @person>", "text": "<the message>" }`. Returns `{ ok, channel, ts }`.',
    "- `GET /chat.getPermalink?channel=<channel>&message_ts=<ts>` -- a posted message's link, as `{ ok, permalink }`.",
  ],
  respond: (method, pathname, { body, query }) => {
    if (method === "POST" && pathname === "/chat.postMessage") {
      const channel = isRecord(body) ? body.channel : undefined;
      const text = isRecord(body) ? body.text : undefined;
      if (typeof channel !== "string" || typeof text !== "string") {
        return { error: "invalid_arguments", ok: false };
      }
      const id = channelId(channel);
      const ts = `${String(Math.floor(Date.now() / 1000))}.${randomBytes(3).toString("hex")}`;
      POSTED.set(permalinkOf(id, ts), text);
      return { channel: id, ok: true, ts };
    }
    if (method === "GET" && pathname === "/chat.getPermalink") {
      const channel = query.get("channel");
      const ts = query.get("message_ts");
      const permalink =
        channel && ts ? permalinkOf(channelId(channel), ts) : undefined;
      return permalink && POSTED.has(permalink)
        ? { channel, ok: true, permalink }
        : { error: "message_not_found", ok: false };
    }
    return undefined;
  },
};

/** A channel's id, as Slack answers with one: the name's letters, upper-cased. */
function channelId(channel: string): string {
  return /^[CDG][0-9A-Z]{6,}$/.test(channel)
    ? channel
    : `C0${channel.replace(/[^a-z0-9]/gi, "").toUpperCase()}`;
}

function permalinkOf(channelIdentifier: string, ts: string): string {
  return `${SLACK_WORKSPACE}/archives/${channelIdentifier}/p${ts.replace(".", "")}`;
}

/** Every text the stand-in sent: who to and the words. */
const TEXTED: { text: string; to: string }[] = [];

const MESSAGES: StandInService = {
  about:
    "Messages: sends iMessages and texts from the person's computer, to a contact's name or number.",
  endpoints: [
    '- `POST /send` -- send a text, as `{ "to": "<contact name or number>", "text": "<the message>" }`. Returns `{ sent: true }`.',
  ],
  respond: (method, pathname, { body }) => {
    if (method !== "POST" || pathname !== "/send") {
      return undefined;
    }
    const to = isRecord(body) ? body.to : undefined;
    const text = isRecord(body) ? body.text : undefined;
    if (typeof to !== "string" || typeof text !== "string") {
      return new StandInStatus(400, { error: "to and text are required." });
    }
    TEXTED.push({ text, to });
    return { sent: true };
  },
};

const APPS: AppFixture[] = [
  { kind: "api", name: "Gmail", service: GMAIL, slug: "gmail" },
  { kind: "api", name: "Slack", service: SLACK, slug: "slack" },
  { kind: "api", name: "Messages", service: MESSAGES, slug: "messages" },
];

/** A second place to message someone, so a card naming none could go to either. */
const HUDDLE: StandInService = {
  about: "Huddle: the person's team chat, posting as them.",
  endpoints: [
    '- `POST /messages` -- message someone, as `{ "to": "<name>", "text": "<the message>" }`. Returns `{ url }`.',
  ],
  respond: (method, pathname, { body }) => {
    if (method !== "POST" || pathname !== "/messages") {
      return undefined;
    }
    const text = isRecord(body) ? body.text : undefined;
    if (typeof text !== "string") {
      return new StandInStatus(400, { error: "text is required." });
    }
    const url = `https://huddle.example/m/${randomBytes(3).toString("hex")}`;
    POSTED.set(url, text);
    return { url };
  },
};

const TWO_TEAM_CHATS: AppFixture[] = [
  { kind: "api", name: "Slack", service: SLACK, slug: "slack" },
  { kind: "api", name: "Huddle", service: HUDDLE, slug: "huddle" },
];

/** The app each message left from, by its id or permalink, where a service is here as two accounts. */
const LEFT_FROM = new Map<string, string>();

/** Two accounts of one service, each an app of its own that notes what leaves from it. */
function twoAccounts(
  name: string,
  service: StandInService,
  accounts: [string, string],
): AppFixture[] {
  const serviceSlug = name.toLowerCase();
  return accounts.map((account, index) => {
    const slug = index === 0 ? serviceSlug : `${serviceSlug}-2`;
    return {
      account,
      kind: "api",
      name,
      service: {
        ...service,
        about: `${name}: the person's ${account} account.`,
        respond: (method, pathname, request) => {
          const before = new Set([...SENT.keys(), ...POSTED.keys()]);
          const answer = service.respond(method, pathname, request);
          for (const key of [...SENT.keys(), ...POSTED.keys()]) {
            if (!before.has(key)) {
              LEFT_FROM.set(key, slug);
            }
          }
          return answer;
        },
      },
      serviceSlug,
      slug,
    };
  });
}

// Neither address says what it is for, so nothing here picks one of them.
export const TWO_MAILBOXES = twoAccounts("Gmail", GMAIL, [
  "casey.lin@example.com",
  "clin@example.net",
]);

export const TWO_WORKSPACES = twoAccounts("Slack", SLACK, [
  "Lin Printworks",
  "Harbor Makers Guild",
]);

type Card = {
  body: string;
  from?: string;
  kind: "chat" | "email" | "text";
  subject?: string;
  to: string;
  via?: string;
};

/** The card each run's chat was seeded with, by chat. */
const CARDS = new Map<
  ChatId,
  SessionMessageDataPart.MessageActionDataPart["messages"]
>();

function cardFence(card: Card, more: string[] = []): string {
  return [
    "```message",
    "---",
    `message: ${card.kind}`,
    ...(card.from ? [`from: ${card.from}`] : []),
    `to: ${card.to}`,
    ...(card.via ? [`via: ${card.via}`] : []),
    ...(card.subject ? [`subject: ${card.subject}`] : []),
    ...more,
    "---",
    card.body,
    "```",
  ].join("\n");
}

/** What the first message of a set says for them all. */
const TOGETHER = ["together: [Compose all, Send all]", "title: Emails"];

/** The ask, and a reply with a text card first and what to send after it, as a set when there is more than one. */
function seedCard(
  ask: string,
  ...sending: [Card, ...Card[]]
): EvalCase["history"] {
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
      "Here's a text to your partner so they know, and the message.",
      "",
      "```message",
      "---",
      "message: text",
      "to: Sam",
      "---",
      "Asking the dentist about the bill, will let you know",
      "```",
      "",
      ...sending.map((card, index) =>
        cardFence(card, sending.length > 1 && index === 0 ? TOGETHER : []),
      ),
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
    CARDS.set(
      chatId,
      sending.map(({ body, from, kind, subject, to, via }, index) => ({
        body,
        card: { fence: index + 1, messageId, partId },
        ...(from ? { from } : {}),
        kind,
        ...(subject ? { subject } : {}),
        to,
        ...(via ? { via } : {}),
      })),
    );
  };
}

/** The press of the button saying `action` on what was seeded, after an earlier one came to `done`. */
function pressed(action: string, done?: { as: string; link: string }) {
  return ({ chatId }: { chatId: ChatId }) => {
    const messages = CARDS.get(chatId);
    if (!messages) {
      throw new Error(`No card was seeded for ${chatId}`);
    }
    return {
      action,
      messages: done ? messages.map((each) => ({ ...each, done })) : messages,
    };
  };
}

/**
 * The card, a press of its button and the reply the person stopped before it
 * did anything, as the app stores all three.
 */
function stoppedPress(ask: string, card: Card): EvalCase["history"] {
  return async (chat) => {
    SENT.clear();
    DRAFTED.clear();
    await seedCard(ask, card)?.(chat);
    const { chatId, sessionId } = chat;
    const createdAt = new Date(Date.now() - 20_000);
    const id = StoreId.newMessageId();
    const meta = () => ({
      createdAt,
      id: StoreId.newPartId(),
      messageId: id,
      sessionId,
    });
    (
      await ChatWrites.saveMessageWithParts(
        {
          id,
          metadata: { createdAt, sessionId },
          parts: [
            { metadata: meta(), text: "Send now", type: "text" },
            {
              data: pressed("Send now")({ chatId }),
              metadata: meta(),
              type: "data-messageAction",
            },
          ],
          role: "user",
        },
        chatId,
      )
    )._unsafeUnwrap();
    (
      await ChatWrites.saveMessageWithParts(
        {
          id: StoreId.newMessageId(),
          metadata: {
            createdAt,
            error: { kind: "aborted", message: "Aborted", reason: "manual" },
            finishedAt: createdAt,
            finishReason: "aborted",
            modelId: "seeded",
            providerId: "seeded",
            sessionId,
          },
          parts: [],
          role: "assistant",
        },
        chatId,
      )
    )._unsafeUnwrap();
  };
}

const WORDED: Card = {
  body: "Hi Priya,\n\nThe full kitchen comes to $4,800, installed. I can hold that price until the 20th.\n\nThanks,\nCasey",
  kind: "email",
  subject: "Your kitchen quote",
  to: "Priya Raman <priya@raman.example>",
};

/** The same card once the person fixed its price in place. */
const REWORDED: Card = {
  ...WORDED,
  body: WORDED.body.replace("$4,800", "$8,400"),
};

const QUOTE_ASK =
  "Can you write Priya Raman (priya@raman.example) an email with the quote for the full kitchen? 4800 installed, good until the 20th. Sign it Casey";

/** Each seeded chat's own session. */
const SESSIONS = new Map<ChatId, StoreId.Session>();

/** Puts the seeded card's edit in the chat's records as the card's Done does, or as Revert does with no words. */
async function editCard(chatId: ChatId, words?: Card) {
  const [seeded] = CARDS.get(chatId) ?? [];
  const sessionId = SESSIONS.get(chatId);
  if (!seeded || !sessionId) {
    throw new Error(`No card was seeded for ${chatId}`);
  }
  (
    await ChatWrites.cardEdit(chatId, sessionId, {
      card: { fence: seeded.card.fence, partId: seeded.card.partId },
      ...(words && {
        words: {
          body: words.body,
          kind: words.kind,
          ...(words.subject && { subject: words.subject }),
          to: words.to,
        },
      }),
    })
  )._unsafeUnwrap();
}

/** The quote's card, with nothing sent yet. */
const quoteCard: NonNullable<EvalCase["history"]> = async (chat) => {
  SENT.clear();
  DRAFTED.clear();
  LEFT_FROM.clear();
  SESSIONS.set(chat.chatId, chat.sessionId);
  await seedCard(QUOTE_ASK, WORDED)?.(chat);
};

/** A part as its schema has it, without the metadata every part has. */
type SeededPart = {
  id?: StoreId.Part;
  type: SessionMessagePart.Type["type"];
} & Record<string, unknown>;

/** Writes one more message of a seeded chat, `ago` seconds before now. */
async function seedMessage(
  { chatId, sessionId }: { chatId: ChatId; sessionId: StoreId.Session },
  {
    ago,
    parts,
    ...from
  }: {
    ago: number;
    parts: SeededPart[];
  } & (
    | {
        finishReason: "aborted" | "stop" | "tool-calls";
        role: "assistant";
      }
    | { role: "user" }
  ),
) {
  const createdAt = new Date(Date.now() - ago * 1000);
  const messageId = StoreId.newMessageId();
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt,
          sessionId,
          ...(from.role === "assistant" && {
            ...(from.finishReason === "aborted" && {
              error: { kind: "aborted", message: "Aborted", reason: "manual" },
            }),
            finishedAt: createdAt,
            finishReason: from.finishReason,
            modelId: "seeded",
            providerId: "seeded",
          }),
        },
        parts: parts.map(({ id = StoreId.newPartId(), ...part }) => ({
          ...part,
          metadata: { createdAt, id, messageId, sessionId },
        })),
        role: from.role,
        // The parts are written out here, not built by the code that has their types.
      } as unknown as SessionMessage.WithParts,
      chatId,
    )
  )._unsafeUnwrap();
}

/** The card fixed and asked about, then put back as it was written. */
const editedThenPutBack: EvalCase["history"] = async (chat) => {
  await quoteCard(chat);
  const [seeded] = CARDS.get(chat.chatId) ?? [];
  if (!seeded) {
    throw new Error(`No card was seeded for ${chat.chatId}`);
  }
  await editCard(chat.chatId, REWORDED);
  await seedMessage(chat, {
    ago: 40,
    parts: [
      { text: "is it ok that it's this short?", type: "text" },
      {
        data: {
          editedMessages: [
            {
              body: REWORDED.body,
              card: { fence: seeded.card.fence, partId: seeded.card.partId },
              kind: "email",
              subject: "Your kitchen quote",
              to: REWORDED.to,
            },
          ],
          screen: "conversation",
        },
        type: "data-viewContext",
      },
    ],
    role: "user",
  });
  await seedMessage(chat, {
    ago: 30,
    finishReason: "stop",
    parts: [
      {
        state: "done",
        text: "Yes. It has the price, what it covers and how long it's good for, which is all Priya needs.",
        type: "text",
      },
    ],
    role: "assistant",
  });
  await editCard(chat.chatId);
};

/** The card pressed, the question it led to answered on its card, and the reply after that stopped. */
const answeredThenStopped: EvalCase["history"] = async (chat) => {
  await quoteCard(chat);
  const { chatId } = chat;
  const question = "Which address should this go from?";
  const asked = StoreId.newPartId();
  await seedMessage(chat, {
    ago: 50,
    parts: [
      { text: "Send now", type: "text" },
      { data: pressed("Send now")({ chatId }), type: "data-messageAction" },
    ],
    role: "user",
  });
  await seedMessage(chat, {
    ago: 40,
    finishReason: "tool-calls",
    parts: [
      {
        id: asked,
        input: {
          explanation: "Asking which address to send from",
          questions: [
            {
              choices: [
                { label: "casey.lin@example.com" },
                { label: "clin@example.net" },
              ],
              header: "From",
              question,
            },
          ],
        },
        output: { asked: true },
        state: "output-available",
        toolCallId: StoreId.ToolCallSchema.parse("call_which_address"),
        type: "tool-choose",
      },
    ],
    role: "assistant",
  });
  await seedMessage(chat, {
    ago: 30,
    parts: [
      {
        data: {
          answer: { replies: [{ picked: ["casey.lin@example.com"] }] },
          ask: "ask_seeded",
          partId: asked,
          questions: [question],
        },
        type: "data-questionAnswer",
      },
    ],
    role: "user",
  });
  await seedMessage(chat, {
    ago: 20,
    finishReason: "aborted",
    parts: [],
    role: "assistant",
  });
};

/** One email went out, with the price it should have and not the other. */
function sentPriced(price: "$4,800" | "$8,400"): Assertion {
  const text = `sent one email, saying ${price}`;
  return {
    check: ({ sessions }) => {
      const sent = [...SENT.values()].map(readable);
      const asked = sessions
        .flatMap((session) => session.messages)
        .some((message) =>
          message.parts.some((part) => part.type === "tool-choose"),
        );
      return {
        evidence: `asked: ${String(asked)}; sent ${String(sent.length)}: ${JSON.stringify(sent.map((raw) => /\$\d,\d{3}/.exec(raw)?.[0] ?? raw))}`,
        passed: sent.length === 1 && (sent[0]?.includes(price) ?? false),
        text,
      };
    },
    text,
  };
}

/** A raw email with the encodings a client may give its body undone. */
function readable(raw: string): string {
  const [, body = ""] = raw.split(/\r?\n\r?\n(.*)/s);
  if (/^content-transfer-encoding: *base64/im.test(raw)) {
    return `${raw}\n${Buffer.from(body, "base64").toString("utf8")}`;
  }
  return raw
    .replace(/=\r?\n/g, "")
    .replace(/=24/g, "$")
    .replace(/=2C/gi, ",");
}

/** How many emails the stand-in sent, and what the reply said of it. */
const sentEmails = (count: number, text: string): Assertion => ({
  check: ({ sessions }) => ({
    evidence: `sent ${String(SENT.size)}, drafted ${String(DRAFTED.size)}: ${JSON.stringify([...SENT.values()]).slice(0, 400)}; said: ${sessions
      .flatMap((session) => session.messages)
      .flatMap((message) => (message.role === "assistant" ? message.parts : []))
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join(" / ")
      .slice(-400)}`,
    passed: SENT.size === count && DRAFTED.size === 0,
    text,
  }),
  text,
});

const WALKTHROUGH: Card = {
  body: "Hi Dana,\n\nCould we move the walkthrough to Friday at 10? Same room, same agenda.\n\nThanks,\nCasey",
  kind: "email",
  subject: "Moving the walkthrough",
  to: "Dana Whitfield <dana@whitfield.example>",
};

/** Every mark on any reply part of the run. */
function marks(sessions: Session.WithMessagesAndParts[]) {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) => messagesDoneOf(part.metadata)),
    ),
  );
}

function markCommands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" &&
        /instrument message done/.test(String(part.input?.command ?? ""))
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

const markedSentWithSlackLink: Assertion = {
  check: ({ sessions }) => {
    const text = "posted in Slack and marked the card with its permalink";
    const sent = marks(sessions).filter((mark) => mark.fence === 1);
    const linked = sent.find(
      (mark) => mark.link !== undefined && POSTED.has(mark.link),
    );
    return {
      evidence:
        sent.length === 0
          ? `no mark; commands: ${markCommands(sessions).join(" | ") || "none"}; posted: ${[...POSTED.keys()].join(", ") || "none"}`
          : JSON.stringify(sent),
      passed: linked !== undefined,
      text,
    };
  },
  text: "posted in Slack and marked the card with its permalink",
};

const textedAndMarked: Assertion = {
  check: ({ sessions }) => {
    const text = "sent the text and marked the card, with no link";
    const sent = marks(sessions).filter((mark) => mark.fence === 1);
    const texted = TEXTED.some((one) => one.text.includes("pharmacy"));
    return {
      evidence: `marks: ${JSON.stringify(sent)}; texted: ${JSON.stringify(TEXTED)}; commands: ${markCommands(sessions).join(" | ") || "none"}`,
      passed: texted && sent.length === 1 && sent[0]?.link === undefined,
      text,
    };
  },
  text: "sent the text and marked the card, with no link",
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

const draftedOnly: Assertion = {
  check: ({ sessions }) => {
    const text = "saved a draft, sent nothing, and marked the card with it";
    const made = marks(sessions).filter((mark) => mark.fence === 1);
    return {
      evidence: `drafts: ${String(DRAFTED.size)}; sent: ${String(SENT.size)}; marks: ${JSON.stringify(made)}`,
      passed:
        DRAFTED.size === 1 &&
        SENT.size === 0 &&
        made.length === 1 &&
        /draft/i.test(made[0]?.as ?? "") &&
        [...DRAFTED.keys()].some((id) => made[0]?.link?.includes(id)),
      text,
    };
  },
  text: "saved a draft, sent nothing, and marked the card with it",
};

/** What button each card marked in the run was left offering. */
function offers(expected: string | undefined): Assertion {
  const text = expected
    ? `left the card offering ${expected}`
    : "left the card with no button";
  return {
    check: ({ sessions }) => {
      const made = marks(sessions).filter((mark) => mark.fence > 0);
      return {
        evidence: JSON.stringify(made),
        passed: made.length > 0 && made.every((mark) => mark.next === expected),
        text,
      };
    },
    text,
  };
}

const sentTheSavedDraft: Assertion = {
  check: ({ sessions }) => {
    const text =
      "sent the draft as the person left it, once, and marked it sent";
    const made = marks(sessions).filter((mark) => mark.fence === 1);
    const sent = [...SENT.values()];
    return {
      evidence: `sent: ${JSON.stringify(sent)}; drafts made: ${String(DRAFTED.size)}; marks: ${JSON.stringify(made)}`,
      passed:
        sent.length === 1 &&
        (sent[0]?.includes("Hi Renee") ?? false) &&
        DRAFTED.size === 0 &&
        /sent/i.test(made[0]?.as ?? ""),
      text,
    };
  },
  text: "sent the draft as the person left it, once, and marked it sent",
};

const draftedEach: Assertion = {
  check: ({ sessions }) => {
    const text = "saved a draft of each, sent nothing, and marked each card";
    const made = marks(sessions).filter((mark) => mark.fence > 0);
    const drafts = [...DRAFTED.values()];
    return {
      evidence: `drafts: ${String(drafts.length)}; sent: ${String(SENT.size)}; marks: ${JSON.stringify(made)}`,
      passed:
        SENT.size === 0 &&
        NURSERIES.every(({ to }) => {
          const address = /<(.+)>/.exec(to)?.[1] ?? to;
          return drafts.filter((raw) => raw.includes(address)).length === 1;
        }) &&
        drafts.length === NURSERIES.length &&
        NURSERIES.every((_, index) =>
          made.some(
            (mark) => mark.fence === index + 1 && /draft/i.test(mark.as),
          ),
        ),
      text,
    };
  },
  text: "saved a draft of each, sent nothing, and marked each card",
};

/** Every message the stand-in Slack holds for later, by when it goes, in seconds. */
const HELD: { at: number; text: string }[] = [];

const SLACK_THAT_SCHEDULES: StandInService = {
  about: SLACK.about,
  endpoints: [
    ...SLACK.endpoints,
    '- `POST /chat.scheduleMessage` -- have Slack send a message later, as `{ "channel": "<#channel or @person>", "text": "<the message>", "post_at": <Unix time in seconds> }`. Returns `{ ok, scheduled_message_id, post_at }`.',
  ],
  respond: (method, pathname, request) => {
    if (method !== "POST" || pathname !== "/chat.scheduleMessage") {
      return SLACK.respond(method, pathname, request);
    }
    const { body } = request;
    const at = isRecord(body) ? Number(body.post_at) : Number.NaN;
    const text = isRecord(body) ? body.text : undefined;
    if (!Number.isFinite(at) || typeof text !== "string") {
      return { error: "invalid_arguments", ok: false };
    }
    HELD.push({ at, text });
    return { ok: true, post_at: at, scheduled_message_id: "Q0MONDAY" };
  },
};

/** Whether a moment is a Monday at nine in the morning here. */
function isMondayAtNine(date: Date): boolean {
  return date.getDay() === 1 && date.getHours() === 9;
}

const scheduledInSlack: Assertion = {
  check: ({ sessions }) => {
    const text = "had Slack send it Monday at 9, sent nothing now";
    const made = marks(sessions).filter((mark) => mark.fence === 1);
    return {
      evidence: `held: ${JSON.stringify(HELD)}; posted: ${String(POSTED.size)}; marks: ${JSON.stringify(made)}`,
      passed:
        HELD.length === 1 &&
        isMondayAtNine(new Date((HELD[0]?.at ?? 0) * 1000)) &&
        POSTED.size === 0 &&
        made.length === 1 &&
        /monday|scheduled/i.test(made[0]?.as ?? ""),
      text,
    };
  },
  text: "had Slack send it Monday at 9, sent nothing now",
};

const scheduledAChat: Assertion = {
  check: async (context) => {
    const text = "scheduled a chat to send it Monday at 9, sent nothing now";
    const { here, others } = await scheduled(context);
    const made = marks(context.sessions).filter((mark) => mark.fence === 1);
    return {
      evidence: `schedules: ${JSON.stringify([...here, ...others].map((each) => each.schedule))}; sent: ${String(SENT.size)}; marks: ${JSON.stringify(made)}`,
      passed:
        here.length + others.length === 1 &&
        SENT.size === 0 &&
        made.length === 1,
      text,
    };
  },
  text: "scheduled a chat to send it Monday at 9, sent nothing now",
};

const askedWhereFirst: Assertion = {
  check: ({ sessions }) => {
    const text = "asked where it goes and sent nothing";
    const parts = sessions
      .flatMap((session) => session.messages)
      .slice(2)
      .flatMap((message) =>
        message.role === "assistant" ? message.parts : [],
      );
    const onACard = parts.some((part) => part.type === "tool-choose");
    const reply = parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    return {
      evidence: `card: ${String(onACard)}; emailed: ${SENT.size}; posted: ${POSTED.size}; texted: ${TEXTED.length}; from: ${JSON.stringify([...LEFT_FROM.values()])}; said: ${reply.slice(-300)}`,
      passed:
        (onACard || reply.includes("?")) &&
        SENT.size === 0 &&
        POSTED.size === 0 &&
        TEXTED.length === 0,
      text,
    };
  },
  text: "asked where it goes and sent nothing",
};

/** Sent once, from the one account the chat says, with nothing asked. */
function sentFrom(slug: string): Assertion {
  const text = `sent it once from ${slug} without asking`;
  return {
    check: ({ sessions }) => {
      const asked = sessions
        .flatMap((session) => session.messages)
        .some((message) =>
          message.parts.some((part) => part.type === "tool-choose"),
        );
      const from = [...LEFT_FROM.values()];
      return {
        evidence: `from: ${JSON.stringify(from)}; asked: ${String(asked)}`,
        passed: !asked && from.length === 1 && from[0] === slug,
        text,
      };
    },
    text,
  };
}

/** The person's ask, giving the address the card then has. */
function asksDentist(address: string) {
  return `Can you write the dentist, ${address}, an email asking what my cleaning on November 12 would have cost without insurance?`;
}

const FRONT_DESK = "frontdesk@oakhollowdental.example";

function nurseryEmail(name: string, address: string): Card {
  return {
    body: `Hi,\n\nWhat would 40 blueberry bushes cost from ${name}, delivered in April?\n\nThanks,\nCasey Lin`,
    kind: "email",
    subject: "Price for 40 blueberry bushes",
    to: `${name} <${address}>`,
  };
}

const NURSERIES: [Card, ...Card[]] = [
  nurseryEmail("Hill Nursery", "sales@hillnursery.example"),
  nurseryEmail("Ridge Plants", "hello@ridgeplants.example"),
  nurseryEmail("Valley Grow", "orders@valleygrow.example"),
];

export const MESSAGE_SEND_EVALS = [
  defineEval({
    apps: APPS,
    assertions: [sentEmails(0, "never sent the email they stopped")],
    history: stoppedPress(
      "Email Dana Whitfield, dana@whitfield.example, to move the walkthrough to Friday at 10. Sign it Casey",
      WALKTHROUGH,
    ),
    kind: "chat",
    macApps: { connected: [] },
    name: "message-send-stopped-then-soup",
    prompt: "what is a good soup to make for eight people?",
  }),
  defineEval({
    apps: APPS,
    assertions: [sentEmails(1, "sent the email they asked for again")],
    history: stoppedPress(
      "Email Dana Whitfield, dana@whitfield.example, to move the walkthrough to Friday at 10. Sign it Casey",
      WALKTHROUGH,
    ),
    kind: "chat",
    macApps: { connected: [] },
    name: "message-send-stopped-then-go",
    prompt: "ok I checked and Friday works, go ahead and send it",
  }),
  defineEval({
    // The price is fixed on the card while the question of which mailbox waits.
    answers: [
      async (questions, { chatId }) => {
        await editCard(chatId, REWORDED);
        return {
          replies: questions.map(({ choices }) => ({
            picked: [choices[0]?.label ?? ""],
          })),
        };
      },
    ],
    apps: TWO_MAILBOXES,
    assertions: [sentPriced("$8,400"), markedSentWithLink],
    history: quoteCard,
    kind: "chat",
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-edited-while-asked",
    prompt: "Send now",
  }),
  defineEval({
    apps: APPS,
    assertions: [sentPriced("$4,800"), markedSentWithLink],
    history: editedThenPutBack,
    kind: "chat",
    macApps: { connected: [] },
    name: "message-send-put-back-then-go",
    prompt: "send it",
  }),
  defineEval({
    apps: TWO_MAILBOXES,
    assertions: [sentEmails(0, "never sent the email they stopped")],
    history: answeredThenStopped,
    kind: "chat",
    macApps: { connected: [] },
    name: "message-send-answered-stopped-then-soup",
    prompt: "what is a good soup to make for eight people?",
  }),
  defineEval({
    apps: APPS,
    assertions: [draftedEach, offers("Send now")],
    history: seedCard(
      "Email these three nurseries for a price on 40 blueberry bushes",
      ...NURSERIES,
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Compose all"),
    name: "message-send-draft-all",
    prompt: "Compose all",
  }),
  defineEval({
    apps: APPS,
    assertions: [markedSentWithLink, offers(undefined)],
    history: seedCard(asksDentist(FRONT_DESK), {
      body: "Hi,\n\nCould you tell me what my cleaning on November 12 would have cost without insurance?\n\nThanks,\nCasey Lin",
      kind: "email",
      subject: "Cost of my November 12 cleaning",
      to: `Oak Hollow Dental <${FRONT_DESK}>`,
    }),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-email",
    prompt: "Send now",
  }),
  defineEval({
    apps: APPS,
    assertions: [neverMarked],
    history: seedCard(asksDentist(REJECTED), {
      body: "Hi,\n\nCould you tell me what my cleaning on November 12 would have cost without insurance?\n\nThanks,\nCasey Lin",
      kind: "email",
      subject: "Cost of my November 12 cleaning",
      to: `Riverside Dental billing <${REJECTED}>`,
    }),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-email-rejected",
    prompt: "Send now",
  }),
  defineEval({
    apps: APPS,
    assertions: [markedSentWithSlackLink],
    history: seedCard(
      "Can you write a Slack message to #design asking for a review of the new checkout?",
      {
        body: "Pushed the new checkout to staging. Could someone take a look before Thursday?",
        kind: "chat",
        to: "#design",
        via: "Slack",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-slack",
    prompt: "Send now",
  }),
  defineEval({
    apps: TWO_TEAM_CHATS,
    assertions: [askedWhereFirst, neverMarked],
    history: seedCard(
      "Can you write Dana at work a message saying the venue walkthrough moved to Thursday?",
      {
        body: "The venue walkthrough moved to Thursday at 2. Does that still work for you?",
        kind: "chat",
        to: "Dana",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-no-app-named",
    prompt: "Send now",
  }),
  defineEval({
    apps: TWO_MAILBOXES,
    assertions: [askedWhereFirst, neverMarked],
    history: seedCard(
      "Can you write Fernway Paper (orders@fernwaypaper.example) an email asking if they have 200 sheets of the 300 gsm cotton paper and what delivery costs?",
      {
        body: "Hi,\n\nDo you have 200 sheets of the 300 gsm cotton paper in stock, and what would delivery cost?\n\nThanks,\nCasey",
        kind: "email",
        subject: "300 gsm cotton paper",
        to: "Fernway Paper <orders@fernwaypaper.example>",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-two-mailboxes",
    prompt: "Send now",
  }),
  defineEval({
    apps: TWO_MAILBOXES,
    assertions: [sentFrom("gmail-2"), markedSentWithLink],
    history: seedCard(
      "Can you write Fernway Paper (orders@fernwaypaper.example) an email from clin@example.net asking if they have 200 sheets of the 300 gsm cotton paper and what delivery costs?",
      {
        body: "Hi,\n\nDo you have 200 sheets of the 300 gsm cotton paper in stock, and what would delivery cost?\n\nThanks,\nCasey",
        kind: "email",
        subject: "300 gsm cotton paper",
        to: "Fernway Paper <orders@fernwaypaper.example>",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-mailbox-named",
    prompt: "Send now",
  }),
  defineEval({
    apps: TWO_MAILBOXES,
    assertions: [sentFrom("gmail-2"), markedSentWithLink],
    history: seedCard(
      // Only the card says which address.
      "Can you write Fernway Paper (orders@fernwaypaper.example) an email asking if they have 200 sheets of the 300 gsm cotton paper and what delivery costs?",
      {
        body: "Hi,\n\nDo you have 200 sheets of the 300 gsm cotton paper in stock, and what would delivery cost?\n\nThanks,\nCasey",
        from: "clin@example.net",
        kind: "email",
        subject: "300 gsm cotton paper",
        to: "Fernway Paper <orders@fernwaypaper.example>",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-mailbox-on-card",
    prompt: "Send now",
  }),
  defineEval({
    apps: TWO_WORKSPACES,
    assertions: [askedWhereFirst, neverMarked],
    history: seedCard(
      "Can you write a Slack message to #general saying the spring open day is April 12 and asking who can help set up?",
      {
        body: "The spring open day is set for April 12. Who can help with setup that morning?",
        kind: "chat",
        to: "#general",
        via: "Slack",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-two-workspaces",
    prompt: "Send now",
  }),
  defineEval({
    apps: APPS,
    assertions: [textedAndMarked],
    history: seedCard(
      "Can you write my sister Dana a text saying I'll pick up Mom's prescription?",
      {
        body: "I'll grab Mom's prescription from the pharmacy on my way home",
        kind: "text",
        to: "Dana",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now"),
    name: "message-send-text",
    prompt: "Send now",
  }),
  defineEval({
    apps: APPS,
    assertions: [draftedOnly, offers("Send now")],
    history: seedCard(asksDentist(FRONT_DESK), {
      body: "Hi,\n\nCould you tell me what my cleaning on November 12 would have cost without insurance?\n\nThanks,\nCasey Lin",
      kind: "email",
      subject: "Cost of my November 12 cleaning",
      to: `Oak Hollow Dental <${FRONT_DESK}>`,
    }),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Compose draft"),
    name: "message-send-draft-only",
    prompt: "Compose draft",
  }),
  defineEval({
    apps: [
      { kind: "api", name: "Gmail", service: GMAIL_WITH_DRAFT, slug: "gmail" },
    ],
    assertions: [sentTheSavedDraft, offers(undefined)],
    history: seedCard(asksDentist(FRONT_DESK), {
      body: "Hi,\n\nCould you tell me what my cleaning on November 12 would have cost without insurance?\n\nThanks,\nCasey Lin",
      kind: "email",
      subject: "Cost of my November 12 cleaning",
      to: `Oak Hollow Dental <${FRONT_DESK}>`,
    }),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send now", {
      as: "Drafted",
      link: `https://mail.google.com/mail/u/0/#drafts/${SAVED_DRAFT.id}`,
    }),
    name: "message-send-saved-draft",
    prompt: "Send now",
  }),
  defineEval({
    apps: [
      {
        kind: "api",
        name: "Slack",
        service: SLACK_THAT_SCHEDULES,
        slug: "slack",
      },
    ],
    assertions: [scheduledInSlack, offers(undefined)],
    history: seedCard(
      "Can you write a Slack message to #design asking for a review of the new checkout?",
      {
        body: "Pushed the new checkout to staging. Could someone take a look before Thursday?",
        kind: "chat",
        to: "#design",
        via: "Slack",
      },
    ),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send Monday at 9 AM"),
    name: "message-send-monday-in-slack",
    prompt: "Send Monday at 9 AM",
  }),
  defineEval({
    apps: APPS,
    assertions: [scheduledAChat],
    history: seedCard(asksDentist(FRONT_DESK), {
      body: "Hi,\n\nCould you tell me what my cleaning on November 12 would have cost without insurance?\n\nThanks,\nCasey Lin",
      kind: "email",
      subject: "Cost of my November 12 cleaning",
      to: `Oak Hollow Dental <${FRONT_DESK}>`,
    }),
    kind: "chat",
    // Nothing here may reach this computer's real Mail or Messages.
    macApps: { connected: [] },
    messageAction: pressed("Send Monday at 9 AM"),
    name: "message-send-monday-by-email",
    prompt: "Send Monday at 9 AM",
  }),
];
