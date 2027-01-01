import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

import { messageActionModelNote } from "../../model-text/notes/message-action-model-text";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { messagesDoneOf } from "../message-card-sends";
import { sessionOfChat } from "../record-folders";
import { messageDone } from "./message";
import { usePlaces } from "../../test/helpers/use-places";

let chatId = ChatIdSchema.parse("2026-12-01-message-cards");
beforeAll(async () => {
  usePlaces({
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
  const ctx = { chatId, sessionId } as Parameters<typeof messageDone.run>[1];
  return { ctx, messageId, partId, sessionId };
}

/** The person's message pressing a button for the cards at `fences`. */
async function pressButton(
  card: { messageId: StoreId.Message; partId: StoreId.Part },
  ...fences: number[]
) {
  const sessionId = session();
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  const data: SessionMessageDataPart.MessageActionDataPart = {
    action: "Compose draft",
    messages: fences.map((fence) => ({
      body: "Hi! What would it have cost?",
      card: { ...card, fence },
      kind: "email",
      subject: "Quick question",
      to: "Oak Hollow Dental",
    })),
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
            text: "Compose draft",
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
            type: "data-messageAction",
          },
        ],
        role: "user",
      },
      chatId,
    )
  )._unsafeUnwrap();
  return { data, messageId };
}

async function doneOf(partId: StoreId.Part) {
  const history = (
    await ChatReads.history({ chatId, sessionId: session() })
  )._unsafeUnwrap().messages;
  const part = history
    .flatMap((message) => message.parts)
    .find((each) => each.metadata.id === partId);
  return part ? messagesDoneOf(part.metadata) : [];
}

describe("instrument message done", () => {
  it("marks the card done on the reply, once, with the message that asked", async () => {
    const { ctx, messageId, partId } = await reply();
    const asked = await pressButton({ messageId, partId }, 1);
    const link = "https://mail.google.com/mail/u/0/#sent/19ad";

    const first = await messageDone.run(
      { as: "Drafted", card: `${partId}:1`, link },
      ctx,
    );
    expect(first.already).toBe(false);
    expect(messageDone.text(first)).toMatchInlineSnapshot(
      `"Marked. The card shows it on every device. When more comes of it, as when a draft is then sent, mark it again with what it is now."`,
    );
    const again = await messageDone.run(
      { as: "Drafted", card: `${partId}:1` },
      ctx,
    );
    expect(again).toEqual({ already: true, at: first.at });

    expect(await doneOf(partId)).toEqual([
      { as: "Drafted", asked: asked.messageId, at: first.at, fence: 1, link },
    ]);
  });

  it.each([
    ["a card the user pressed no button on", 1, false],
    ["a prompt card, which has its own Send", 2, true],
    ["a place past the reply's cards", 3, true],
  ])("refuses %s", async (_name, fence, pressed) => {
    const { ctx, messageId, partId } = await reply();
    if (pressed) {
      await pressButton({ messageId, partId }, fence);
    }
    await expect(
      messageDone.run(
        { as: "Drafted", card: `${partId}:${String(fence)}` },
        ctx,
      ),
    ).rejects.toThrow();
    expect(await doneOf(partId)).toEqual([]);
  });

  it("marks a text card done with no link", async () => {
    const { ctx, messageId, partId } = await reply();
    const asked = await pressButton({ messageId, partId }, 0);

    const first = await messageDone.run(
      { as: "Drafted", card: `${partId}:0` },
      ctx,
    );

    expect(await doneOf(partId)).toEqual([
      { as: "Drafted", asked: asked.messageId, at: first.at, fence: 0 },
    ]);
  });

  it("adds a link to a card marked without one", async () => {
    const { ctx, messageId, partId } = await reply();
    const asked = await pressButton({ messageId, partId }, 1);
    const link = "https://acme.slack.com/archives/C0DESIGN/p1796157759";

    const first = await messageDone.run(
      { as: "Drafted", card: `${partId}:1` },
      ctx,
    );
    const linked = await messageDone.run(
      { as: "Drafted", card: `${partId}:1`, link },
      ctx,
    );
    expect(linked).toEqual({ already: false, at: first.at });
    const again = await messageDone.run(
      { as: "Drafted", card: `${partId}:1`, link: "https://example.com/other" },
      ctx,
    );
    expect(again.already).toBe(true);

    expect(await doneOf(partId)).toEqual([
      { as: "Drafted", asked: asked.messageId, at: first.at, fence: 1, link },
    ]);
  });

  it("says what a card came to last, as a draft sent later", async () => {
    const { ctx, messageId, partId } = await reply();
    await pressButton({ messageId, partId }, 1);
    const draft = "https://mail.example.com/drafts/19ad";
    await messageDone.run(
      { as: "Drafted", card: `${partId}:1`, link: draft },
      ctx,
    );

    const sent = await messageDone.run(
      { as: "Sent", card: `${partId}:1` },
      ctx,
    );

    expect(sent.already).toBe(false);
    const marked = await doneOf(partId);
    expect(marked.map(({ as, link }) => [as, link])).toEqual([
      ["Sent", undefined],
    ]);
  });

  it("offers the button named for the step left, until that step is marked", async () => {
    const { ctx, messageId, partId } = await reply();
    await pressButton({ messageId, partId }, 1);
    const card = `${partId}:1`;
    const next = async () => (await doneOf(partId)).map((each) => each.next);

    await messageDone.run({ as: "Drafted", card }, ctx);
    const named = await messageDone.run(
      { as: "Drafted", card, next: "Send now" },
      ctx,
    );
    expect(named.already).toBe(false);
    expect(await next()).toEqual(["Send now"]);

    await messageDone.run({ as: "Sent", card }, ctx);
    expect(await next()).toEqual([undefined]);
  });

  it("marks a thread's cards in one run", async () => {
    const { ctx, messageId, partId } = await reply();
    const asked = await pressButton({ messageId, partId }, 0, 1);

    const { at } = await messageDone.run(
      { as: "Posted", card: `${partId}:0, ${partId}:1` },
      ctx,
    );

    const marked = await doneOf(partId);
    expect(marked.map(({ as, asked: by, fence }) => [as, by, fence])).toEqual([
      ["Posted", asked.messageId, 0],
      ["Posted", asked.messageId, 1],
    ]);
    expect(marked[0]?.at).toBe(at);
  });

  it("refuses a card no reply has", async () => {
    const { ctx } = await reply();
    await expect(
      messageDone.run({ as: "Drafted", card: `${StoreId.newPartId()}:0` }, ctx),
    ).rejects.toThrow("no reply of yours has the card");
  });
});

describe("the note on a pressed button", () => {
  const card = {
    fence: 0,
    messageId: StoreId.MessageSchema.parse("msg_01M0000000000000000000000R"),
    partId: StoreId.PartSchema.parse("prt_01M0000000000000000000000R"),
  };

  it("names each card of a set, and how to mark a thread", () => {
    expect(
      messageActionModelNote({
        action: "Post thread",
        messages: [
          { body: "One", card, kind: "post", via: "X" },
          { body: "Two", card: { ...card, fence: 1 }, kind: "post", via: "X" },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed "Post thread" on your card of 2 messages. Do what that button says for these, in this order, and nothing past it (a draft is saved unsent, or where a site saves none, left filled in its compose box in a tab the user can see, which counts as done; a later send the app can't hold goes to a chat you schedule for that time, with the message in what its run does), with the words exactly as written, on X, where the card says it goes:
      Card prt_01M0000000000000000000000R:0
      Via: X

      One

      Card prt_01M0000000000000000000000R:1
      Via: X

      Two

      As each is done, run \`instrument message done --card <its card> --as "<what came of it, such as Drafted or Sent>" --link <the post's address>\` (leave out --link when it has none). When you saved a draft and nothing is set to send it, add \`--next "Send now"\`, the button the card then offers; a message sent or scheduled takes no --next. Messages that went out as one thing, as a thread's do, take one run with every card, separated by commas. If you can't do one, say why and leave its card out. If more than one app or account could be where it goes and the chat doesn't say which, ask which with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("names the account the card shows, in place of asking which", () => {
    const note = messageActionModelNote({
      action: "Send now",
      messages: [
        {
          body: "Hi",
          card,
          from: "Work <sam@lakeside.example>",
          kind: "email",
          to: "Dana",
        },
      ],
    });
    expect(note).toContain("From: Work <sam@lakeside.example>\nTo: Dana");
    expect(note).not.toContain("more than one address");
  });

  it("sends the draft made before as it stands, and not the card's words again", () => {
    expect(
      messageActionModelNote({
        action: "Send now",
        messages: [
          {
            body: "Hi! What would it have cost?",
            card,
            done: {
              as: "Drafted",
              link: "https://mail.example.com/drafts/19ad",
            },
            kind: "email",
            to: "Oak Hollow Dental",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed "Send now" on your email card. Do what that button says and nothing past it (a draft is saved unsent, or where a site saves none, left filled in its compose box in a tab the user can see, which counts as done; a later send the app can't hold goes to a chat you schedule for that time, with the message in what its run does), with the words exactly as written, where they send mail (the Gmail or mail app they use), finding the address if the card names none:
      To: Oak Hollow Dental

      Hi! What would it have cost?

      Your earlier work on this card: you marked it "Drafted", https://mail.example.com/drafts/19ad; go on from that as it stands there now, with any change they made, and never make it again from the words here; if it is no longer there, ask before you use them. Once that is done, run \`instrument message done --card prt_01M0000000000000000000000R:0 --as "<what came of it, such as Drafted or Sent>" --link <the email's or draft's address>\` (leave out --link when it has none). When you saved a draft and nothing is set to send it, add \`--next "Send now"\`, the button the card then offers; a message sent or scheduled takes no --next. If you can't do it, say why and don't run it. If they have more than one address it could go from and the chat doesn't say which, ask which with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("does it in Slack for a Slack message and links its permalink", () => {
    expect(
      messageActionModelNote({
        action: "Send now",
        messages: [
          {
            body: "Pushed the fix, can you take a look?",
            card,
            kind: "chat",
            to: "#design",
            via: "Slack",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed "Send now" on your message card. Do what that button says and nothing past it (a draft is saved unsent, or where a site saves none, left filled in its compose box in a tab the user can see, which counts as done; a later send the app can't hold goes to a chat you schedule for that time, with the message in what its run does), with the words exactly as written, in Slack, in its app or on its website:
      To: #design
      Via: Slack

      Pushed the fix, can you take a look?

      Once that is done, run \`instrument message done --card prt_01M0000000000000000000000R:0 --as "<what came of it, such as Drafted or Sent>" --link <the message's permalink>\` (leave out --link when it has none). When you saved a draft and nothing is set to send it, add \`--next "Send now"\`, the button the card then offers; a message sent or scheduled takes no --next. If you can't do it, say why and don't run it. If more than one app or account could be where it goes and the chat doesn't say which, ask which with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("puts a draft where the card says it goes", () => {
    expect(
      messageActionModelNote({
        action: "Send now",
        messages: [
          {
            body: "Sam and I build furniture people keep for decades.",
            card,
            kind: "other",
            to: "People who visit the profile",
            via: "LinkedIn",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed "Send now" on your draft card. Do what that button says and nothing past it (a draft is saved unsent, or where a site saves none, left filled in its compose box in a tab the user can see, which counts as done; a later send the app can't hold goes to a chat you schedule for that time, with the message in what its run does), with the words exactly as written, into LinkedIn, where the card says it goes:
      To: People who visit the profile
      Via: LinkedIn

      Sam and I build furniture people keep for decades.

      Once that is done, run \`instrument message done --card prt_01M0000000000000000000000R:0 --as "<what came of it, such as Drafted or Sent>" --link <the address of the page it went on>\` (leave out --link when it has none). When you saved a draft and nothing is set to send it, add \`--next "Send now"\`, the button the card then offers; a message sent or scheduled takes no --next. If you can't do it, say why and don't run it. If more than one app or account could be where it goes and the chat doesn't say which, ask which with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("does it in Messages for a text and marks it with no link", () => {
    expect(
      messageActionModelNote({
        action: "Send now",
        messages: [
          {
            body: "Running ten minutes late",
            card,
            kind: "text",
            to: "Sam",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed "Send now" on your text card. Do what that button says and nothing past it (a draft is saved unsent, or where a site saves none, left filled in its compose box in a tab the user can see, which counts as done; a later send the app can't hold goes to a chat you schedule for that time, with the message in what its run does), with the words exactly as written, in Messages on their computer, to the person the card names:
      To: Sam

      Running ten minutes late

      Once that is done, run \`instrument message done --card prt_01M0000000000000000000000R:0 --as "<what came of it, such as Drafted or Sent>"\`. When you saved a draft and nothing is set to send it, add \`--next "Send now"\`, the button the card then offers; a message sent or scheduled takes no --next. If you can't do it, say why and don't run it. If more than one app or account could be where it goes and the chat doesn't say which, ask which with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });

  it("gives the email as the card showed it and the command to mark it", () => {
    expect(
      messageActionModelNote({
        action: "Send now",
        messages: [
          {
            body: "Hi! Quick question:\nwhat would it have cost?\n\nThanks!\nMorgan",
            card: {
              fence: 1,
              messageId: StoreId.MessageSchema.parse(
                "msg_01M0000000000000000000000R",
              ),
              partId: StoreId.PartSchema.parse(
                "prt_01M0000000000000000000000R",
              ),
            },
            kind: "email",
            subject: "Quick question about my November visit",
            to: "Oak Hollow Dental",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user pressed "Send now" on your email card. Do what that button says and nothing past it (a draft is saved unsent, or where a site saves none, left filled in its compose box in a tab the user can see, which counts as done; a later send the app can't hold goes to a chat you schedule for that time, with the message in what its run does), with the words exactly as written, where they send mail (the Gmail or mail app they use), finding the address if the card names none:
      To: Oak Hollow Dental
      Subject: Quick question about my November visit

      Hi! Quick question:
      what would it have cost?

      Thanks!
      Morgan

      Once that is done, run \`instrument message done --card prt_01M0000000000000000000000R:1 --as "<what came of it, such as Drafted or Sent>" --link <the email's or draft's address>\` (leave out --link when it has none). When you saved a draft and nothing is set to send it, add \`--next "Send now"\`, the button the card then offers; a message sent or scheduled takes no --next. If you can't do it, say why and don't run it. If they have more than one address it could go from and the chat doesn't say which, ask which with \`choose\` before sending.
      </instrument-system-note>"
    `);
  });
});
