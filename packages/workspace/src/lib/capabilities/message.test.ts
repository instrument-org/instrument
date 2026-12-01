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
  "Here it is:\n\n```message\n---\nmessage: text\nto: Marcy\n---\nStill broken\n```\n\n```message\n---\nmessage: email\nto: Berry Farms Dental\nsubject: Quick question\n---\nHi! What would it have cost?\n```";

function session() {
  const sessionId = sessionOfChat(chatId);
  if (!sessionId) {
    throw new Error("The chat has no session");
  }
  return sessionId;
}

/** A reply with the two cards, and the context a chat's own command runs in. */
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
    to: "Berry Farms Dental",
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
  )._unsafeUnwrap();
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
    ["a card that is no email", 0, true],
    ["a place past the reply's cards", 2, true],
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

  it("refuses a card no reply has", async () => {
    const { ctx } = await reply();
    await expect(
      messageSent.run({ card: `${StoreId.newPartId()}:0` }, ctx),
    ).rejects.toThrow("no reply of yours has the card");
  });
});

describe("the note on a pressed Send", () => {
  it("gives the email as the card showed it and the command to mark it", () => {
    expect(
      messageSendModelNote({
        body: "Hi! Quick question:\nwhat would it have cost?\n\nThanks!\nJeremy",
        card: {
          fence: 1,
          messageId: StoreId.MessageSchema.parse(
            "msg_01M0000000000000000000000R",
          ),
          partId: StoreId.PartSchema.parse("prt_01M0000000000000000000000R"),
        },
        kind: "email",
        subject: "Quick question about my November visit",
        to: "Berry Farms Dental",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed Send on your email card. Send it for them exactly as written, from where they send mail (the Gmail or mail app they use), finding the address if the card names none:
      To: Berry Farms Dental
      Subject: Quick question about my November visit

      Hi! Quick question:
      what would it have cost?

      Thanks!
      Jeremy

      Once it has gone, run \`instrument message sent --card prt_01M0000000000000000000000R:1 --link <the sent email's address>\` (leave out --link when it has none). If you can't send it, say why and don't run it.
      </instrument-system-note>"
    `);
  });
});
