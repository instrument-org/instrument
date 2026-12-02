import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { AbsolutePathSchema } from "../schemas/paths";

import { SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { ChatIdSchema } from "../schemas/chat-id";
import { closeAsksOf, recordAsk } from "./chat/asks";
import { chatGrants } from "./chat/grants";
import { ChatWrites } from "./chat-writes";
import { forgetMemory, memoryDir, saveMemory } from "./memory/store";
import { newMessage } from "./new-message";
import { isTypedByUser } from "./typed-by-user";

const modelURI = AIGatewayModelURI.Schema.parse(
  "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
);

it("tells the agent a card to run a command as administrator is still up", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-test"));
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const command = "systemsetup -settimezone America/New_York";
  const send = async () => {
    const message = (
      await newMessage({
        chatId,
        modelURI,
        prompt: "What does this do?",
        sessionId,
      })
    )._unsafeUnwrap();
    if (!message || !("role" in message)) throw new Error("expected a message");
    return SessionMessage.toUIMessages([message])
      .flatMap(({ parts }) => parts)
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
  };

  expect(await send()).not.toContain("is still up");
  await recordAsk(
    { chatId, reason: "Changes the time zone.", sessionId },
    "admin",
    command,
  );
  expect(await send()).toContain(
    `The card to run \`${command}\` as an administrator is still up. Answer the user's question; don't ask to run it again.`,
  );
  await closeAsksOf(chatId, undefined);
  expect(await send()).not.toContain("is still up");
});

it.each([
  { lines: ["Make it shorter", "Add a summary"], picked: 1 },
  { lines: ["Make it shorter"] },
])(
  "records the suggestions showing at a send, which the model never reads: %o",
  async (suggestions) => {
    createMockChatConfig(ChatIdSchema.parse("new-message-suggestions"));
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);

    const message = (
      await newMessage({
        chatId,
        modelURI,
        prompt: "Add a summary",
        sessionId,
        suggestions,
      })
    )._unsafeUnwrap();
    if (!message || !("role" in message)) throw new Error("expected a message");

    expect(
      message.parts.find((part) => part.type === "data-suggestions")?.data,
    ).toEqual(suggestions);
    const without = {
      ...message,
      parts: message.parts.filter((part) => part.type !== "data-suggestions"),
    };
    expect(await SessionMessage.toModelMessages([message], {})).toEqual(
      await SessionMessage.toModelMessages([without], {}),
    );
  },
);

it("sends files chosen on a card as copies, grants nothing, and says which card", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-picked"));
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "picked-"));
  const lease = path.join(outside, "lease.pdf");
  await fs.writeFile(lease, "the lease");

  const message = (
    await newMessage({
      chatId,
      files: [
        {
          filename: "lease.pdf",
          mimeType: "application/pdf",
          path: AbsolutePathSchema.parse(lease),
          size: 9,
        },
      ],
      modelURI,
      picked: { ask: "part-1", card: "pick", of: "files" },
      prompt: "",
      sessionId,
    })
  )._unsafeUnwrap();
  if (!message || !("role" in message)) throw new Error("expected a message");

  const attachments = message.parts.find(
    (part) => part.type === "data-attachments",
  );
  expect(attachments?.data).toMatchObject({
    files: [{ filePath: "attachments/lease.pdf" }],
    picked: { ask: "part-1", card: "pick", of: "files" },
  });
  expect(await chatGrants(chatId)).toEqual([]);
  // The person's own message, which moves the card past.
  expect(isTypedByUser(message)).toBe(true);
  expect(
    SessionMessage.toUIMessages([message])
      .flatMap(({ parts }) => parts)
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n"),
  ).toContain(
    "The user chose these on the card you put up with pick_files. Copies of them are at the paths listed below.",
  );
});

// Finding: docs/findings/context-rollover-open-leads.md, "Memory and disk
// notes across a rollover, and in tasks". Its memory half does not reach a
// task: only a chat's message is told memory, so what `rolledOverAfter`
// reads for a task never decides a memory note.
it("tells memory on a chat's message and never on a task's", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-memory"));
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await saveMemory(memoryDir(), {
    name: "units",
    text: "Prefers metric units.",
  });
  try {
    const asked = (
      await newMessage({ chatId, modelURI, prompt: "Hello", sessionId })
    )._unsafeUnwrap();
    if (!asked || !("role" in asked)) throw new Error("expected a message");
    (await ChatWrites.saveMessageWithParts(asked, chatId))._unsafeUnwrap();
    const taskSessionId = StoreId.newSessionId();
    (
      await ChatWrites.saveSession(
        {
          createdAt: new Date(),
          forkedAtMessageId: asked.id,
          id: taskSessionId,
          parentId: sessionId,
          title: "Task",
        },
        chatId,
      )
    )._unsafeUnwrap();
    // A change since the chat was told, which a chat's next message tells.
    await saveMemory(memoryDir(), {
      name: "units",
      text: "Prefers imperial units.",
    });

    const assigned = (
      await newMessage({
        chatId,
        fromChat: { kind: "assignment", text: "Convert the recipe." },
        modelURI,
        prompt: "",
        sessionId: taskSessionId,
      })
    )._unsafeUnwrap();
    if (!assigned || !("role" in assigned)) {
      throw new Error("expected a message");
    }

    expect(asked.parts.map((part) => part.type)).toContain("data-memory");
    expect(assigned.parts.map((part) => part.type)).not.toContain(
      "data-memory",
    );
  } finally {
    await forgetMemory(memoryDir(), "units");
  }
});
