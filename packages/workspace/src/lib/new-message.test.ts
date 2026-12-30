import { PERSON_ALLOWS } from "../test/helpers/person-allows";
import { createMemoryAppsConfig } from "./apps/memory-config";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";

import { AbsolutePathSchema } from "../schemas/paths";

import { SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { chatFor } from "../test/helpers/chat-record";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { writeWorkspaceRecord } from "../test/helpers/workspace-record";
import { ChatIdSchema } from "../schemas/chat-id";
import { closeAsksOf, recordAsk, recordPick } from "./chat/asks";
import { chatGrants } from "./chat/grants";
import { ChatWrites } from "./chat-writes";
import { forgetMemory, memoryDir, saveMemory } from "./memory/store";
import { computerNotesMessage, newMessage } from "./new-message";
import { isTypedByUser } from "./typed-by-user";
import { workspacePlaces } from "./workspace-places";
import { viewContextModelNote } from "../model-text/notes/view-context-model-text";
import { createMockServices } from "../test/helpers/mock-services";
import { recordingWorkspace } from "../test/helpers/recording-workspace";
import { createStubBrowserConfig } from "../test/helpers/stub-browser-config";
import { STUB_TRASH } from "../test/helpers/stub-trash";
import { NO_MODELS } from "../test/helpers/no-models";
import {
  forgetRecordedActions,
  RECORDED_HISTORY,
  recordActions,
} from "../test/helpers/recorded-actions";

const browser = createStubBrowserConfig();

const apps = createMemoryAppsConfig();

const workspace = recordingWorkspace();
const services = createMockServices({
  models: NO_MODELS,
  personData: {},
  preferences: PERSON_ALLOWS,
  browser,
  tabHost: {},
  apps,
  workspace,
});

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
        services,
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
    { chatId, reason: "Changes the time zone.", sessionId, signal: undefined },
    "admin",
    command,
  );
  expect(await send()).toContain(
    `The card to run \`${command}\` as an administrator is still up. Answer the user's question; don't ask to run it again.`,
  );
  await closeAsksOf(chatId, undefined);
  expect(await send()).not.toContain("is still up");
});

it("tells the agent which of its cards the message closed", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  createMockChatConfig(ChatIdSchema.parse("new-message-closed-cards"));
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const closed = async (picked?: string) => {
    const message = (
      await newMessage({
        chatId,
        modelURI,
        ...(picked && {
          picked: { ask: picked, card: "pick" as const, of: "files" as const },
        }),
        prompt: "Why do I have to sign in?",
        services,
        sessionId,
      })
    )._unsafeUnwrap();
    if (!message || !("role" in message)) throw new Error("expected a message");
    return message.parts.flatMap((part) =>
      part.type === "data-closedCards" ? part.data.cards : [],
    );
  };
  const asker = { chatId, sessionId, signal: undefined };

  expect(await closed()).toEqual([]);

  await recordAsk({ ...asker, reason: "Changes the time zone." }, "admin", "x");
  // A task's card stays up past what the person writes.
  await recordAsk(
    { ...asker, sessionId: StoreId.newSessionId() },
    "app",
    "Photos",
  );
  await recordAsk({ ...asker, title: "Sign in to Shopify" }, "page", "tab_a1", {
    page: { title: "Log in", url: "https://shopify.com/login" },
  });
  const partId = StoreId.newPartId();
  await recordPick(
    { ...asker, messageId: StoreId.newMessageId(), partId },
    { of: "files", what: "the receipts", why: "To add them up." },
  );
  vi.setSystemTime(Date.now() + 1000);

  const page = { for: "page", target: "tab_a1", title: "Sign in to Shopify" };
  expect(await closed()).toEqual([
    page,
    { for: "files", target: "the receipts" },
  ]);
  // Choosing the files on the card answers it.
  expect(await closed(partId)).toEqual([page]);
  // Another chat writing here is not the person moving past a card.
  const fromChat = (
    await newMessage({
      chatId,
      fromChat: { kind: "message", text: "Fares went up." },
      modelURI,
      prompt: "",
      services,
      sessionId,
    })
  )._unsafeUnwrap();
  if (!fromChat || !("role" in fromChat)) throw new Error("expected a message");
  expect(fromChat.parts.map(({ type }) => type)).not.toContain(
    "data-closedCards",
  );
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
        services,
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

it("notes what the person did in the app, their pages among it, unless they keep it to themselves", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-actions"));
  onTestFinished(forgetRecordedActions);
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  recordActions([
    [
      Date.now() - 60_000,
      { kind: "page", title: "Ferries", url: "https://example.com/ferries" },
    ],
  ]);
  const noted = async (mayShareActions: () => boolean) => {
    const message = (
      await newMessage({
        chatId,
        modelURI,
        prompt: "Which one is cheaper?",
        services: createMockServices({
          ...services,
          personData: RECORDED_HISTORY,
          preferences: { ...PERSON_ALLOWS, mayShareActions },
        }),
        sessionId,
      })
    )._unsafeUnwrap();
    if (!message || !("role" in message)) throw new Error("expected a message");
    return message.parts.find((part) => part.type === "data-actions")?.data;
  };

  expect(await noted(() => true)).toMatchObject({
    rows: [{ count: 1, kind: "page" }],
  });
  expect(await noted(() => false)).toBeUndefined();
});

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
      services,
      sessionId,
    })
  )._unsafeUnwrap();
  if (!message || !("role" in message)) throw new Error("expected a message");

  const attachments = message.parts.find(
    (part) => part.type === "data-attachments",
  );
  expect(attachments?.data).toMatchObject({
    files: [{ filePath: `attachments/${message.id}/lease.pdf` }],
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

// Only a chat's message is told memory, so what `rolledOverAfter` reads
// for a task never decides a memory note.
it("tells memory on a chat's message and never on a task's", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-memory"));
  await writeWorkspaceRecord(workspacePlaces().rootDir);
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await saveMemory(memoryDir(), {
    name: "units",
    text: "Prefers metric units.",
  });
  try {
    const asked = (
      await newMessage({
        chatId,
        modelURI,
        prompt: "Hello",
        services,
        sessionId,
      })
    )._unsafeUnwrap();
    if (!asked || !("role" in asked)) throw new Error("expected a message");
    (await ChatWrites.saveMessageWithParts(asked, chatId))._unsafeUnwrap();
    const taskSessionId = StoreId.newSessionId();
    (
      await ChatWrites.startSession(chatId, {
        createdAt: new Date(),
        forkedAt: asked.id,
        id: taskSessionId,
        parent: sessionId,
        startedAs: "Task",
      })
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
        services,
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
    await forgetMemory(memoryDir(), "units", { trash: STUB_TRASH });
  }
});

// Pins a local send's message whole, ids and times aside, so moving the
// notes about this computer out of the person's own parts changes nothing a
// send from this computer writes.
it("writes a local send's parts in the same order with the same data", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-whole"));
  await writeWorkspaceRecord(workspacePlaces().rootDir);
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "whole-"));
  const notes = path.join(outside, "notes.txt");
  await fs.writeFile(notes, "the notes");
  await saveMemory(memoryDir(), {
    name: "replies",
    text: "Prefers short replies.",
  });

  const message = (
    await newMessage({
      asks: {
        asks: [
          {
            file: { name: "notes.txt", path: notes },
            instruction: "Shorten this",
            target: "whole file",
          },
        ],
      },
      chatId,
      files: [
        {
          filename: "notes.txt",
          mimeType: "text/plain",
          path: AbsolutePathSchema.parse(notes),
          size: 9,
        },
      ],
      modelURI,
      prompt: "Summarize these with [$writing](skill:writing)",
      services,
      sessionId,
      suggestions: { lines: ["Make it shorter"] },
      viewing: { file: { name: "notes.txt", path: notes }, screen: "file" },
    })
  )._unsafeUnwrap();
  if (!message || !("role" in message)) throw new Error("expected a message");

  const stable = JSON.parse(
    JSON.stringify(message.parts)
      .replaceAll(outside, "<outside>")
      .replaceAll(message.id, "<message>")
      .replaceAll(sessionId, "<session>"),
    (key, value: unknown) =>
      ["at", "createdAt", "id", "modifiedAt", "sentAt", "told"].includes(key)
        ? "<varies>"
        : // The file's path, as the host spells it and as the shell does
          // (`/c/...` on Windows), comes out as one placeholder.
          ["agentPath", "filePath", "path"].includes(key) &&
            typeof value === "string" &&
            value.includes(path.basename(outside))
          ? `<outside>/${path.basename(value.replaceAll("\\", "/"))}`
          : value,
  ) as unknown;
  expect(stable).toMatchInlineSnapshot(`
    [
      {
        "metadata": {
          "createdAt": "<varies>",
          "id": "<varies>",
          "messageId": "<message>",
          "sessionId": "<session>",
        },
        "text": "Summarize these with [$writing](skill:writing)",
        "type": "text",
      },
      {
        "data": {
          "names": [
            "writing",
          ],
        },
        "metadata": {
          "createdAt": "<varies>",
          "id": "<varies>",
          "messageId": "<message>",
          "sessionId": "<session>",
        },
        "type": "data-skillMentions",
      },
      {
        "data": {
          "lines": [
            "Make it shorter",
          ],
        },
        "metadata": {
          "createdAt": "<varies>",
          "id": "<varies>",
          "messageId": "<message>",
          "sessionId": "<session>",
        },
        "type": "data-suggestions",
      },
      {
        "data": {
          "file": {
            "agentPath": "<outside>/notes.txt",
            "name": "notes.txt",
            "path": "<outside>/notes.txt",
          },
          "screen": "file",
        },
        "metadata": {
          "createdAt": "<varies>",
          "id": "<varies>",
          "messageId": "<message>",
          "sessionId": "<session>",
        },
        "type": "data-viewContext",
      },
      {
        "data": {
          "asks": [
            {
              "file": {
                "name": "notes.txt",
                "path": "<outside>/notes.txt",
              },
              "instruction": "Shorten this",
              "target": "whole file",
            },
          ],
        },
        "metadata": {
          "createdAt": "<varies>",
          "id": "<varies>",
          "messageId": "<message>",
          "sessionId": "<session>",
        },
        "type": "data-asks",
      },
      {
        "data": {
          "files": [
            {
              "agentPath": "<outside>/notes.txt",
              "filePath": "<outside>/notes.txt",
              "filename": "notes.txt",
              "mimeType": "text/plain",
              "modifiedAt": "<varies>",
              "size": 9,
            },
          ],
        },
        "metadata": {
          "createdAt": "<varies>",
          "id": "<varies>",
          "messageId": "<message>",
          "sessionId": "<session>",
        },
        "type": "data-attachments",
      },
      {
        "data": {
          "forgotten": [],
          "memories": [
            {
              "at": "<varies>",
              "name": "replies",
              "text": "Prefers short replies.",
            },
          ],
          "more": 0,
          "sentAt": "<varies>",
          "tells": "whole",
          "told": "<varies>",
        },
        "metadata": {
          "createdAt": "<varies>",
          "id": "<varies>",
          "messageId": "<message>",
          "sessionId": "<session>",
        },
        "type": "data-memory",
      },
    ]
  `);
});

it("writes only what the person chose for another computer, which adds its own notes after", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-elsewhere"));
  await writeWorkspaceRecord(workspacePlaces().rootDir);
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "elsewhere-"));
  const notes = path.join(outside, "notes.txt");
  await fs.writeFile(notes, "the notes");
  await saveMemory(memoryDir(), {
    name: "replies",
    text: "Prefers short replies.",
  });

  const message = (
    await newMessage({
      chatId,
      elsewhere: true,
      files: [
        {
          filename: "notes.txt",
          mimeType: "text/plain",
          path: AbsolutePathSchema.parse(notes),
          size: 9,
        },
      ],
      modelURI,
      prompt: "Summarize these",
      services,
      sessionId,
      viewing: { file: { name: "notes.txt", path: notes }, screen: "file" },
    })
  )._unsafeUnwrap();
  if (!message || !("role" in message)) throw new Error("expected a message");

  expect(message.parts.map(({ type }) => type)).toEqual([
    "text",
    "data-attachments",
  ]);
  expect(
    message.parts.find((part) => part.type === "data-attachments")?.data,
  ).toMatchObject({
    files: [{ filePath: `attachments/${message.id}/notes.txt` }],
  });
  expect(await chatGrants(chatId)).toEqual([]);

  await ChatWrites.saveMessageWithParts(message, chatId);
  const after = await computerNotesMessage({
    asked: message,
    chatId,
    services,
  });
  expect(after.parts.map(({ type }) => type)).toContain("data-memory");
  expect(after.parts.map(({ type }) => type)).not.toContain("text");
});

it("carries the chats and pages put on a message to the computer that runs it", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-elsewhere-links"));
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const page = "https://example.com/pricing";

  const message = (
    await newMessage({
      chatId,
      elsewhere: true,
      modelURI,
      prompt: "Compare these",
      services,
      sessionId,
      viewing: {
        attached: [
          {
            id: "2026-12-01-garden-plans-ab12",
            kind: "chat",
            title: "Garden plans",
          },
          { kind: "page", title: "Pricing", url: page },
          { items: [{ kind: "file", path: "/tmp/notes.txt" }], kind: "paths" },
        ],
        page: { title: "Pricing", url: page },
        screen: "browser",
      },
    })
  )._unsafeUnwrap();
  if (!message || !("role" in message)) throw new Error("expected a message");

  const viewing = message.parts.find(
    (part) => part.type === "data-viewContext",
  )?.data;
  expect(viewing).toEqual({
    attached: [
      {
        id: "2026-12-01-garden-plans-ab12",
        kind: "chat",
        title: "Garden plans",
      },
      { kind: "page", title: "Pricing", url: page },
    ],
    links: [
      {
        title: "Garden plans",
        url: "instrument://chat/2026-12-01-garden-plans-ab12",
      },
      { title: "Pricing", url: page },
    ],
    screen: "conversation",
  });
  if (!viewing) throw new Error("expected the view context");
  const told = viewContextModelNote(viewing, (at) => at);
  expect(told).toContain("They attached the chat [Garden plans]");
  expect(told).toContain(`"Pricing" at ${page}`);
});

it("measures the gap on another computer's notes from the message before the person's", async () => {
  createMockChatConfig(ChatIdSchema.parse("new-message-elsewhere-gap"));
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const said = (createdAt: Date, text: string) => {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: { createdAt, sessionId },
      parts: [
        {
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId: id,
            sessionId,
          },
          text,
          type: "text" as const,
        },
      ],
      role: "user" as const,
    };
  };
  const earlier = said(new Date(Date.now() - 2 * 60 * 60 * 1000), "Hi");
  await ChatWrites.saveMessageWithParts(earlier, chatId);
  const asked = said(new Date(), "Summarize the notes");
  await ChatWrites.saveMessageWithParts(asked, chatId);

  const notes = await computerNotesMessage({
    asked,
    chatId,
    services,
  });

  expect(
    notes.parts.find((part) => part.type === "data-messageGap")?.data,
  ).toEqual({ minutes: 120 });
});
