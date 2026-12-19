import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { messageSendModelNote } from "../../model-text/notes/message-send-model-text";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { messagesSentOf } from "../message-card-sends";
import { sessionOfChat } from "../record-folders";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { messageSent } from "./message";

let chatId = ChatIdSchema.parse("2026-12-01-message-cards");
beforeAll(async () => {
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(
      path.join(fs.mkdtempSync(path.join(os.tmpdir(), "message-")), "chats"),
    ),
    rootDir: WorkspaceDirSchema.parse(
      fs.mkdtempSync(path.join(os.tmpdir(), "message-")),
    ),
  });
  chatId = await chatFor(StoreId.newSessionId(), chatId);
});

const REPLY =
  "Here it is:\n\n```message\n---\nmessage: text\nto: Marcy\n---\nStill broken\n```\n\n```message\n---\nmessage: email\nto: Oak Hollow Dental\nsubject: Quick question\n---\nHi! What would it have cost?\n```\n\n```message\n---\nmessage: prompt\n---\nFind the bill\n```";

function session() {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    throw new Error("The chat has no session");
  }
  return sessionId;
}

/** A reply with the three cards, and the context a chat's own command runs in. */
async function reply() {
  const sessionId = session();
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const partId = StoreId.newPartId();
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt,
          finishReason: "stop",
          modelId: "m",
          providerId: "p",
          sessionId,
        },
        parts: [
          {
            metadata: { createdAt, id: partId, messageId, sessionId },
            state: "done",
            text: REPLY,
            type: "text",
          },
        ],
        role: "assistant",
      },
      chatId,
    )
  )._unsafeUnwrap();
  const ctx = { chatId, sessionId } as Parameters<typeof messageSent.run>[1];
  return { ctx, messageId, partId, sessionId };
}

/** The person's message pressing Send on the card at `fence`. */
async function pressSend(
  card: { messageId: StoreId.Message; partId: StoreId.Part },
  fence: number,
) {
  const sessionId = session();
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const data: SessionMessageDataPart.MessageSendDataPart = {
    body: "Hi! What would it have cost?",
    card: { ...card, fence },
    kind: "email",
    subject: "Quick question",
    to: "Oak Hollow Dental",
  };
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: { createdAt, sessionId },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId,
              sessionId,
            },
            text: "Send this email",
            type: "text",
          },
          {
            data,
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId,
              sessionId,
            },
            type: "data-messageSend",
          },
        ],
        role: "user",
      },
      chatId,
    )
  )._unsafeUnwrap();
  return { data, messageId };
}

async function sentOf(partId: StoreId.Part) {
  const history = (
    await ChatReads.history({ chatId, sessionId: session() })
  )._unsafeUnwrap().messages;
  const part = history
    .flatMap((message) => message.parts)
    .find((each) => each.metadata.id === partId);
  return part ? messagesSentOf(part.metadata) : [];
}

describe("instrument message sent", () => {
  it("marks the card sent on the reply, once, with the message that asked", async () => {
    const { ctx, messageId, partId } = await reply();
    const asked = await pressSend({ messageId, partId }, 1);
    const link = "https://mail.google.com/mail/u/0/#sent/19ad";

    const first = await messageSent.run({ card: `${partId}:1`, link }, ctx);
    expect(first.already).toBe(false);
    expect(messageSent.text(first)).toMatchInlineSnapshot(
      `"Marked sent. The card shows it on every device."`,
    );
    const again = await messageSent.run({ card: `${partId}:1` }, ctx);
    expect(again).toEqual({ already: true, at: first.at });

    expect(await sentOf(partId)).toEqual([
      { asked: asked.messageId, at: first.at, fence: 1, link },
    ]);
  });

  it.each([
    ["a card the user didn't press Send on", 1, false],
    ["a prompt card, which has its own Send", 2, true],
    ["a place past the reply's cards", 3, true],
  ])("refuses %s", async (_name, fence, pressed) => {
    const { ctx, messageId, partId } = await reply();
    if (pressed) {
      await pressSend({ messageId, partId }, fence);
    }
    await expect(
      messageSent.run({ card: `${partId}:${String(fence)}` }, ctx),
    ).rejects.toThrow();
    expect(await sentOf(partId)).toEqual([]);
  });

  it("marks a text card sent with no link", async () => {
    const { ctx, messageId, partId } = await reply();
    const asked = await pressSend({ messageId, partId }, 0);

    const first = await messageSent.run({ card: `${partId}:0` }, ctx);

    expect(await sentOf(partId)).toEqual([
      { asked: asked.messageId, at: first.at, fence: 0 },
    ]);
  });

  it("adds a link to a card marked without one", async () => {
    const { ctx, messageId, partId } = await reply();
    const asked = await pressSend({ messageId, partId }, 1);
    const link = "https://acme.slack.com/archives/C0DESIGN/p1796157759";

    const first = await messageSent.run({ card: `${partId}:1` }, ctx);
    const linked = await messageSent.run({ card: `${partId}:1`, link }, ctx);
    expect(linked).toEqual({ already: false, at: first.at });
    const again = await messageSent.run(
      { card: `${partId}:1`, link: "https://example.com/other" },
      ctx,
    );
    expect(again.already).toBe(true);

    expect(await sentOf(partId)).toEqual([
      { asked: asked.messageId, at: first.at, fence: 1, link },
    ]);
  });

  it("refuses a card no reply has", async () => {
    const { ctx } = await reply();
    await expect(
      messageSent.run({ card: `${StoreId.newPartId()}:0` }, ctx),
    ).rejects.toThrow("no reply of yours has the card");
  });
});

describe("the note on a pressed Send", () => {
  const card = {
    fence: 0,
    messageId: StoreId.MessageSchema.parse("msg_01M0000000000000000000000R"),
    partId: StoreId.PartSchema.parse("prt_01M0000000000000000000000R"),
  };

  it("sends a Slack message in Slack and links its permalink", () => {
    expect(
      messageSendModelNote({
        body: "Pushed the fix, can you take a look?",
        card,
        kind: "chat",
        to: "#design",
        via: "Slack",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed Send on your message card. Send it for them exactly as written, in Slack, in its app or on its website:
      To: #design
      Via: Slack

      Pushed the fix, can you take a look?

      Once it has gone, run \`instrument message sent --card prt_01M0000000000000000000000R:0 --link <the sent message's permalink>\` (leave out --link when it has none). If you can't send it, say why and don't run it. If you can't tell where it goes, ask with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("puts a draft where the card says it goes", () => {
    expect(
      messageSendModelNote({
        body: "Sam and I build furniture people keep for decades.",
        card,
        kind: "other",
        to: "People who visit the profile",
        via: "LinkedIn",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed Send on your draft card. Send it for them exactly as written, into LinkedIn, where the card says it goes:
      To: People who visit the profile
      Via: LinkedIn

      Sam and I build furniture people keep for decades.

      Once it has gone, run \`instrument message sent --card prt_01M0000000000000000000000R:0 --link <the address of the page it went on>\` (leave out --link when it has none). If you can't send it, say why and don't run it. If you can't tell where it goes, ask with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("sends a text from Messages and marks it with no link", () => {
    expect(
      messageSendModelNote({
        body: "Running ten minutes late",
        card,
        kind: "text",
        to: "Sam",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed Send on your text card. Send it for them exactly as written, from Messages on their computer, to the person the card names:
      To: Sam

      Running ten minutes late

      Once it has gone, run \`instrument message sent --card prt_01M0000000000000000000000R:0\`. If you can't send it, say why and don't run it. If you can't tell where it goes, ask with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("gives the email as the card showed it and the command to mark it", () => {
    expect(
      messageSendModelNote({
        body: "Hi! Quick question:\nwhat would it have cost?\n\nThanks!\nMorgan",
        card: {
          fence: 1,
          messageId: StoreId.MessageSchema.parse(
            "msg_01M0000000000000000000000R",
          ),
          partId: StoreId.PartSchema.parse("prt_01M0000000000000000000000R"),
        },
        kind: "email",
        subject: "Quick question about my November visit",
        to: "Oak Hollow Dental",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed Send on your email card. Send it for them exactly as written, from where they send mail (the Gmail or mail app they use), finding the address if the card names none:
      To: Oak Hollow Dental
      Subject: Quick question about my November visit

      Hi! Quick question:
      what would it have cost?

      Thanks!
      Morgan

      Once it has gone, run \`instrument message sent --card prt_01M0000000000000000000000R:1 --link <the sent email's address>\` (leave out --link when it has none). If you can't send it, say why and don't run it.
      </instrument-system-note>"
    `);
  });
});
