import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type ChatId } from "../../schemas/chat-id";
import { type DeviceId } from "../../schemas/device-id";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { writtenIn } from "../../test/helpers/chat-task";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { ChatWrites } from "../chat-writes";
import { forgetChatFolders } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { workspacePlaces } from "../workspace-places";
import { recordAsk } from "./asks";
import { askedWorkOn, chatsWorkedInHere, workForElsewhere } from "./running-on";
import { usePlaces } from "../../test/helpers/use-places";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

const workspace = recordingWorkspace();

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "running-on-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

type Chat = { chatId: ChatId; sessionId: StoreId.Session };

/** A chat with the person's message in it, and the message. */
async function chatWithMessage(): Promise<
  Chat & { messageId: StoreId.Message }
> {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  await writtenIn(chatId);
  await replied({ chatId, sessionId });
  const messageId = StoreId.newMessageId();
  const createdAt = new Date();
  const written = await ChatWrites.saveMessageWithParts(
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
          text: "Summarize the notes.",
          type: "text",
        },
      ],
      role: "user",
    },
    chatId,
  );
  if (written.isErr()) throw written.error;
  return { chatId, messageId, sessionId };
}

/**
 * The chat's turn for its message asked by another computer and taken. The records are written as `chatRecords().device` in a test,
 * so a turn running there is one asked of that device.
 */
async function turnTaken(chat: Awaited<ReturnType<typeof chatWithMessage>>) {
  const ask = StoreId.newSessionId();
  const asked = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
    at: new Date(),
    device: chatRecords().device,
    from: DEVICE_B,
    id: ask,
    kind: "turn",
    turn: { message: chat.messageId },
  });
  if (asked.isErr()) throw asked.error;
  const answered = await ChatWrites.deviceAnswer(chat.chatId, chat.sessionId, {
    ask,
    result: "taken",
  });
  if (answered.isErr()) throw answered.error;
}

/** The reply that ends the chat's turn. */
async function replied(chat: Chat) {
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id: StoreId.newMessageId(),
      metadata: {
        createdAt: new Date(),
        finishedAt: new Date(),
        finishReason: "stop",
        modelId: "claude-sonnet-5-5",
        providerId: "anthropic",
        sessionId: chat.sessionId,
      },
      parts: [],
      role: "assistant",
    },
    chat.chatId,
  );
  if (saved.isErr()) throw saved.error;
}

describe("the work another computer runs for the workspace's chats", () => {
  it("lists a chat's turn it took while the turn runs, and not once it ends", async () => {
    const chat = await chatWithMessage();
    await turnTaken(chat);

    expect(await askedWorkOn(workspace, chatRecords().device)).toMatchObject([
      { chatId: chat.chatId, from: DEVICE_B, kind: "turn" },
    ]);

    await replied(chat);
    expect(await askedWorkOn(workspace, chatRecords().device)).toEqual([]);
  });
});

describe("what this computer runs for other devices", () => {
  // The records are written as `chatRecords().device`, whose answers count only for that device.
  beforeEach(() => {
    usePlaces({ deviceId: chatRecords().device });
  });

  /** A task of a new chat's that `from` asked this computer for, and it took. */
  async function taskTaken(from: DeviceId) {
    const chat = await chatWithMessage();
    const task = StoreId.newSessionId();
    const here = workspacePlaces().deviceId;
    const asked = await ChatWrites.deviceAsk(chat.chatId, chat.sessionId, {
      at: new Date(),
      device: here,
      from,
      id: "ask-1",
      kind: "task",
      task: {
        brief: "Look in Downloads.",
        forkedAt: chat.messageId,
        handle: "t1",
        session: task,
        title: "Find the signed contract",
      },
    });
    if (asked.isErr()) throw asked.error;
    const answered = await ChatWrites.deviceAnswer(
      chat.chatId,
      chat.sessionId,
      { ask: "ask-1", result: "taken" },
    );
    if (answered.isErr()) throw answered.error;
    return { chatId: chat.chatId, task };
  }

  /** A workspace where the session's agent is alive. */
  const working = (chatId: ChatId, sessionId: StoreId.Session) =>
    recordingWorkspace({
      state: {
        sessionRefsByChatId: new Map([
          [
            chatId,
            [
              {
                getSnapshot: () => ({
                  context: { sessionId, whenDone: [] },
                  tags: new Set(["agent.alive"]),
                }),
              },
            ],
          ],
        ]),
      },
    });

  it("lists one while its agent works, and not once it has stopped", async () => {
    const { chatId, task } = await taskTaken(DEVICE_B);

    expect(await workForElsewhere(working(chatId, task), chatId)).toEqual([
      {
        chatId,
        from: "another computer",
        kind: "task",
        sessionId: task,
        title: "Find the signed contract",
      },
    ]);
    expect(await workForElsewhere(workspace, chatId)).toEqual([]);
  });

  it("lists a message sent here while its turn runs, and not a later turn of the chat's", async () => {
    const chat = await chatWithMessage();
    await turnTaken(chat);
    const atWork = working(chat.chatId, chat.sessionId);

    expect(await workForElsewhere(atWork, chat.chatId)).toMatchObject([
      { from: "another computer", kind: "turn", sessionId: chat.sessionId },
    ]);

    await replied(chat);
    expect(await workForElsewhere(atWork, chat.chatId)).toEqual([]);
  });

  it("still finds one that has waited on a card for days, and not a chat gone quiet", async () => {
    const quiet = await taskTaken(DEVICE_B);
    const { chatId, task } = await taskTaken(DEVICE_B);
    await recordAsk(
      { chatId, sessionId: task, signal: undefined },
      "folder",
      path.join(rootDir, "Contracts"),
    );
    const inThreeDays = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);

    const found = await chatsWorkedInHere(workspace, inThreeDays);
    expect(found).toContain(chatId);
    expect(found).not.toContain(quiet.chatId);
    expect(await workForElsewhere(workspace, chatId)).toMatchObject([
      { kind: "task", sessionId: task, waitingFor: expect.any(String) },
    ]);
  });

  it("leaves out one this computer asked itself for", async () => {
    const { chatId, task } = await taskTaken(workspacePlaces().deviceId);

    expect(await workForElsewhere(working(chatId, task), chatId)).toEqual([]);
  });
});
