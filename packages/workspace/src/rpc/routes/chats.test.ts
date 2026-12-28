import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { err } from "neverthrow";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { chatModelChoice, chatModelURI } from "../../lib/chat-settings";
import { renameChat } from "../../lib/chat/chats";
import { grantFolder } from "../../lib/chat/grants";
import { recordAsk } from "../../lib/chat/asks";
import { ChatReads } from "../../lib/chat-reads";
import { ChatWrites } from "../../lib/chat-writes";
import { TypedError } from "../../lib/errors";
import { sessionOfChat } from "../../lib/record-folders";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { workspacePlaces } from "../../lib/workspace-places";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { WINDOW_ID } from "../../schemas/window-id";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../../test/helpers/chat-task";
import { chatRecords } from "../../lib/records/chat-records";
import { deviceAskOfTaskAsk } from "../../schemas/task-ask";
import { type WorkspaceRPCContext } from "../base";
import { chats } from "./chats";
import { chatTitle } from "../../lib/chat-info";
import { readActions } from "../../lib/actions/read";
import { forgetRecordedActions } from "../../test/helpers/recorded-actions";
import { ChatIdSchema } from "../../schemas/chat-id";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

const workspace = recordingWorkspace();
const services = createMockServices({
  models: NO_MODELS,
  browser,
  tabHost: {},
  workspace,
});

// A chat, and a record that is not one. The chat is a folder under a
// workspace root of this file's own.
let chatId = ChatIdSchema.parse("2026-09-26-conversation");
beforeAll(async () => {
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(
      path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), "chat-routes-")),
        "chats",
      ),
    ),
    rootDir: WorkspaceDirSchema.parse(
      fs.mkdtempSync(path.join(os.tmpdir(), "chat-routes-")),
    ),
  });
  chatId = await chatFor(StoreId.newSessionId(), chatId);
});
const otherChatId = ChatIdSchema.parse("chat-other");

describe("chats.tasks", () => {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services,
    workspaceConfig: getWorkspaceConfig(),
    workspaceRef: workspace,
  };

  it("refuses the window and a record that is no chat, since nothing lists every chat's tasks", async () => {
    for (const id of [WINDOW_ID, otherChatId]) {
      await expect(call(chats.tasks, { id }, { context })).rejects.toThrow(
        "That chat is not there any more.",
      );
    }
  });

  // Its turn ended with the card it ran into still up: no agent is at work,
  // but it waits on the person, and a Stop takes it off the card.
  it("lists a task waiting on a card as waiting, with a stop, though no agent is at work", async () => {
    const pantry = await chatFor(StoreId.newSessionId());
    const task = await chatTaskFor(pantry, { title: "Count the jars" });
    await recordAsk(
      { chatId: pantry, sessionId: task, signal: undefined },
      "folder",
      "/Users/me/Pantry",
    );

    expect(await call(chats.tasks, { id: pantry }, { context })).toEqual([
      expect.objectContaining({
        status: {
          kind: "waiting",
          line: "Waiting for your OK to use “Pantry”",
        },
        stoppable: true,
        working: false,
      }),
    ]);
  });

  // Its log has not reached this computer, so it has no session here.
  it("lists a task another computer took and has not started as starting there", async () => {
    const sessionId = StoreId.newSessionId();
    const shed = await chatFor(sessionId);
    await writtenIn(shed);
    const [forkedAt] = (
      await ChatReads.messageIds({ chatId: shed, sessionId })
    )._unsafeUnwrap();
    const asked = await ChatWrites.deviceAsk(
      shed,
      sessionId,
      deviceAskOfTaskAsk({
        ask: "ask-1",
        at: new Date(),
        brief: "Sort the seed packets.",
        device: chatRecords().device,
        forkedAt: forkedAt!,
        from: workspacePlaces().deviceId,
        handle: "t1",
        id: StoreId.newSessionId(),
        status: "pending",
        title: "Sort the seeds",
      }),
    );
    const answered = await ChatWrites.deviceAnswer(shed, sessionId, {
      ask: "ask-1",
      result: "taken",
    });
    expect(asked.isOk() && answered.isOk()).toBe(true);

    expect(await call(chats.tasks, { id: shed }, { context })).toEqual([
      expect.objectContaining({
        status: { kind: "running", line: "Starting on the other computer" },
        step: "Starting on the other computer",
        stoppable: true,
        title: "Sort the seeds",
        unstarted: true,
        working: true,
      }),
    ]);
  });
});

describe("chats.live.tasks", () => {
  it("answers again when the chat starts a task", async () => {
    // No agent is alive in a test; the list asks the machine whether one is.
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      services,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: workspace,
    };
    const controller = new AbortController();
    const live = await call(
      chats.live.tasks,
      { id: chatId },
      { context, signal: controller.signal },
    );
    expect((await live.next()).value).toEqual([]);

    await chatTaskFor(chatId, { title: "Child" });

    const next = await live.next();
    expect(
      next.done ? [] : next.value.map((task) => [task.handle, task.title]),
    ).toEqual([["t1", "Child"]]);
    controller.abort();
    await live.return?.(undefined).catch(() => undefined);
  });
});

describe("chats.live.taskTitles", () => {
  it("answers again when a task starts or is renamed", async () => {
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      services,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: workspace,
    };
    const pantry = await chatFor(StoreId.newSessionId());
    const controller = new AbortController();
    const live = await call(
      chats.live.taskTitles,
      { id: pantry },
      { context, signal: controller.signal },
    );
    const titles = (
      next: IteratorResult<{ id: StoreId.Session; title: string }[]>,
    ) => (next.done ? undefined : next.value.map((task) => task.title));
    expect(titles(await live.next())).toEqual([]);

    const task = await chatTaskFor(pantry, { title: "Count the jars" });
    expect(titles(await live.next())).toEqual(["Count the jars"]);

    await ChatWrites.setting(pantry, task, {
      field: "title",
      value: { auto: true, text: "Count the tins" },
    });
    expect(titles(await live.next())).toEqual(["Count the tins"]);
    controller.abort();
    await live.return?.(undefined).catch(() => undefined);
  });
});

describe("chats.live.activity", () => {
  it("answers with the one chat's live agents and none of another's", async () => {
    const own = StoreId.newSessionId();
    const sessionRef = (sessionId: StoreId.Session, tags: string[]) => ({
      getSnapshot: () => ({
        context: { sessionId, whenDone: [] },
        tags: new Set(tags),
      }),
    });
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      services: createMockServices({
        models: NO_MODELS,
        browser,
        tabHost: {},
        workspace: recordingWorkspace({
          state: {
            sessionRefsByChatId: new Map([
              [
                chatId,
                [
                  sessionRef(own, ["agent.alive"]),
                  sessionRef(StoreId.newSessionId(), ["agent.done"]),
                ],
              ],
              [
                otherChatId,
                [sessionRef(StoreId.newSessionId(), ["agent.alive"])],
              ],
            ]),
          },
        }),
      }),
      workspaceConfig: getWorkspaceConfig(),
      // Only the snapshot's session refs are read.
      workspaceRef: recordingWorkspace({
        state: {
          sessionRefsByChatId: new Map([
            [
              chatId,
              [
                sessionRef(own, ["agent.alive"]),
                sessionRef(StoreId.newSessionId(), ["agent.done"]),
              ],
            ],
            [
              otherChatId,
              [sessionRef(StoreId.newSessionId(), ["agent.alive"])],
            ],
          ]),
        },
      }),
    };
    const controller = new AbortController();
    const live = await call(
      chats.live.activity,
      { id: chatId },
      { context, signal: controller.signal },
    );
    expect((await live.next()).value).toEqual({
      chatId,
      sessionActors: [{ sessionId: own, tags: ["agent.alive"] }],
    });
    controller.abort();
    await live.return?.(undefined).catch(() => undefined);
  });
});

describe("chats.live.info", () => {
  it("answers again when the chat is renamed", async () => {
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      services,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: workspace,
    };
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("The chat has no session");
    }
    const now = new Date();
    await ChatWrites.startSession(chatId, { createdAt: now, id: sessionId });
    const controller = new AbortController();
    const live = await call(
      chats.live.info,
      { id: chatId },
      { context, signal: controller.signal },
    );
    const title = (next: IteratorResult<{ title: string }>) =>
      next.done ? undefined : next.value.title;
    expect(title(await live.next())).not.toBe("Lisbon trip");

    await renameChat(chatId, "Lisbon trip");

    expect(title(await live.next())).toBe("Lisbon trip");
    controller.abort();
    await live.return?.(undefined).catch(() => undefined);
  });
});

describe("chats.rename", () => {
  it("keeps the rename in History, under the new title with the old one beside it, and only once", async () => {
    forgetRecordedActions();
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      services,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: workspace,
    };
    const start = Date.now();
    await renameChat(chatId, "Pantry restock");
    const rename = (title: string) =>
      call(chats.rename, { id: chatId, title }, { context });
    await rename("Garden plans");
    await rename("Garden plans");
    // A title past what a chat keeps is kept, and recorded, cut short.
    const long = "Garden ".repeat(30).trim();
    await rename(long);
    await rename(long);
    // Brought back while in the inbox already, then archived and back.
    await call(chats.unarchive, { id: chatId }, { context });
    await call(chats.archive, { id: chatId }, { context });
    await call(chats.unarchive, { id: chatId }, { context });
    const cut = await chatTitle(chatId);
    expect(cut?.length).toBeLessThan(long.length);
    const changes = (
      await readActions({ personData: {}, since: start - 1000 })
    ).filter((action) => action.kind === "change");
    expect(changes[0]).toMatchObject({
      from: "Pantry restock",
      id: chatId,
      thing: "chat",
    });
    expect(changes.map((action) => [action.did, action.name])).toEqual([
      ["renamed", "Garden plans"],
      ["renamed", cut],
      ["archived", cut],
      ["unarchived", cut],
    ]);
  });
});

// The window has shown the change already, and takes it back and says so
// only where the route fails.
describe("a change to a chat that is not saved", () => {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services,
    workspaceConfig: getWorkspaceConfig(),
    workspaceRef: workspace,
  };
  it.each([
    [
      "rename",
      () => call(chats.rename, { id: chatId, title: "Unsaved" }, { context }),
    ],
    ["archive", () => call(chats.archive, { id: chatId }, { context })],
  ])("fails its %s", async (_name, change) => {
    vi.spyOn(ChatWrites, "setting").mockResolvedValueOnce(
      err(new TypedError.Storage("disk full")),
    );
    await expect(change()).rejects.toThrow("not saved");
  });
});

describe("chats.setModel", () => {
  it("picks the chat's model and keeps its choice until one is sent", async () => {
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      services,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: workspace,
    };
    const chat = await chatFor(StoreId.newSessionId());
    const sonnet = AIGatewayModelURI.Schema.parse(
      "anthropic/claude-sonnet-5.5?provider=claude-account&providerConfigId=mock-provider-config-id",
    );
    const sol = AIGatewayModelURI.Schema.parse(
      "openai/gpt-6.2-sol?provider=chatgpt-account&providerConfigId=mock-provider-config-id",
    );
    const high = {
      effort: "high",
      model: "claude-sonnet-5.5",
      provider: "claude-account",
    };

    await call(
      chats.setModel,
      { id: chat, modelChoice: high, modelURI: sonnet },
      { context },
    );
    expect(await chatModelURI(NO_MODELS, chat)).toBe(sonnet);
    expect(await chatModelChoice(chat)).toEqual(high);

    await call(chats.setModel, { id: chat, modelURI: sol }, { context });
    expect(await chatModelURI(NO_MODELS, chat)).toBe(sol);
    expect(await chatModelChoice(chat)).toEqual(high);

    await call(
      chats.setModel,
      { id: chat, modelChoice: null, modelURI: sol },
      { context },
    );
    expect(await chatModelChoice(chat)).toBeUndefined();
  });
});

describe("chats.live.folders", () => {
  it("answers again when the chat is granted a folder", async () => {
    const context: WorkspaceRPCContext = {
      hasStarted: true,
      services,
      workspaceConfig: getWorkspaceConfig(),
      workspaceRef: workspace,
    };
    const granted = fs.mkdtempSync(path.join(os.tmpdir(), "granted-"));
    const controller = new AbortController();
    const live = await call(
      chats.live.folders,
      { id: chatId },
      { context, signal: controller.signal },
    );
    const paths = (next: IteratorResult<Record<string, { path: string }>>) =>
      next.done ? [] : Object.values(next.value).map((folder) => folder.path);
    expect(paths(await live.next())).not.toContain(granted);

    await grantFolder({ chatId, path: granted, source: "card" });

    expect(paths(await live.next())).toContain(granted);
    controller.abort();
    await live.return?.(undefined).catch(() => undefined);
  });
});

describe("chats.sendPrompt", () => {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services,
    workspaceConfig: getWorkspaceConfig(),
    workspaceRef: workspace,
  };
  const REPLY =
    "Start it as its own chat:\n\n```message\n---\nmessage: prompt\n---\nFind the prices\n```\n\n```message\n---\nmessage: prompt\nto: Claude Code\n---\nAdd a table\n```";

  async function reply(metadata: Record<string, unknown> = {}) {
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("The chat has no session");
    }
    const createdAt = new Date();
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const written = await ChatWrites.saveMessageWithParts(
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
            metadata: {
              createdAt,
              id: partId,
              messageId,
              sessionId,
              ...metadata,
            },
            state: "done",
            text: REPLY,
            type: "text",
          },
        ],
        role: "assistant",
      },
      chatId,
    );
    if (written.isErr()) {
      throw written.error;
    }
    return { id: chatId, messageId, partId, sessionId };
  }

  it("answers a card already sent with the chat it started, and starts nothing", async () => {
    const card = await reply({
      promptsSent: [
        { at: "2026-11-25T11:31:00.000Z", chat: otherChatId, fence: 0 },
      ],
    });
    expect(
      await call(
        chats.sendPrompt,
        { ...card, body: "Find the prices", fence: 0 },
        { context },
      ),
    ).toEqual({ chat: otherChatId, listed: null, sessionId: null });
  });

  it.each([
    ["a prompt for another app's agent", 1],
    ["a place past the reply's last card", 2],
  ])("refuses %s", async (_name, fence) => {
    const card = await reply();
    await expect(
      call(
        chats.sendPrompt,
        { ...card, body: "Add a table", fence },
        { context },
      ),
    ).rejects.toThrow("The reply has no such prompt");
  });
});

describe("chats.feedbackPicture", () => {
  const context: WorkspaceRPCContext = {
    hasStarted: true,
    services,
    workspaceConfig: getWorkspaceConfig(),
    workspaceRef: workspace,
  };
  const PNG =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

  // The log keeps the picture's bytes in a blob, and the conversation the
  // card is drawn from reads none back, so the card asks for them.
  it("reads back the window picture an offer attaches, which the conversation leaves out", async () => {
    const sessionId = StoreId.newSessionId();
    const offerChat = await chatFor(sessionId);
    const messageId = StoreId.newMessageId();
    const partId = StoreId.newPartId();
    const createdAt = new Date();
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
              input: {
                activity: "Offering to send feedback",
                explanation: "",
                reason: "Other sites loaded fine.",
                title: "The tab crashed",
                windowPicture: true,
                writeup: "It crashed three times.",
              },
              metadata: {
                createdAt,
                endedAt: createdAt,
                id: partId,
                messageId,
                sessionId,
                startedAt: createdAt,
              },
              output: {
                offered: true,
                picture: {
                  base64Data: PNG,
                  height: 1,
                  mimeType: "image/png",
                  viewHeight: 1,
                  viewWidth: 1,
                  width: 1,
                },
              },
              state: "output-available",
              toolCallId: "call-1",
              type: "tool-offer_feedback",
            },
          ],
          role: "assistant",
        },
        offerChat,
      )
    ).match(
      () => undefined,
      (error) => {
        console.log("SAVE ERR", error.message, error.cause);
      },
    );

    const shown = (
      await ChatReads.transcript({ chatId: offerChat, sessionId })
    )._unsafeUnwrap();
    expect(shown[0]?.parts[0]).toMatchObject({
      output: { picture: { mediaType: "image/png" } },
    });
    expect(shown[0]?.parts[0]).not.toMatchObject({
      output: { picture: { base64Data: expect.any(String) } },
    });

    const ids = { id: offerChat, messageId, partId, sessionId };
    expect(await call(chats.feedbackPicture, ids, { context })).toEqual({
      base64Data: PNG,
      mimeType: "image/png",
    });
    expect(
      await call(
        chats.feedbackPicture,
        { ...ids, partId: StoreId.newPartId() },
        { context },
      ),
    ).toBeNull();
  });
});
