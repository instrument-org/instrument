import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { type TaskAsk } from "../../schemas/task-ask";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor, writtenIn } from "../../test/helpers/chat-task";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { chatDir, forgetChatFolders } from "../record-folders";
import { DEVICE_A, DEVICE_B } from "../records/test-records";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  ASK_EXPIRES_MS,
  askStep,
  newsOfAsks,
  startTasksLeftAskedHere,
  UNSTARTED_WAKE_MS,
  unwatchAsks,
  watchAsksLeftOpen,
  watchedAsks,
} from "./tasks-elsewhere";

const ASKED_AT = new Date("2026-03-02T10:00:00Z");

const ask: TaskAsk = {
  at: ASKED_AT,
  brief: "Turn off Slack sounds.",
  device: DEVICE_B,
  forkedAt: StoreId.newMessageId(),
  from: DEVICE_A,
  handle: "t1",
  id: StoreId.newSessionId(),
  title: "Turn off Slack sounds",
};

const after = (ms: number) => new Date(ASKED_AT.getTime() + ms);

describe("askStep", () => {
  it.each([
    [
      "waits before the few minutes are up",
      UNSTARTED_WAKE_MS - 1,
      false,
      "none",
    ],
    [
      "says it has not started once they are",
      UNSTARTED_WAKE_MS,
      false,
      "unstarted",
    ],
    ["says so once", UNSTARTED_WAKE_MS, true, "none"],
    ["takes it back after the hour", ASK_EXPIRES_MS, true, "expired"],
  ])("%s", (_, waited, toldUnstarted, kind) => {
    expect(
      askStep({
        ask,
        endedAt: undefined,
        now: after(waited),
        started: false,
        told: { unstarted: toldUnstarted },
      }).kind,
    ).toBe(kind);
  });

  it("leaves a withdrawn ask alone", () => {
    expect(
      askStep({
        ask: { ...ask, withdrawn: true },
        endedAt: undefined,
        now: after(ASK_EXPIRES_MS * 2),
        started: false,
        told: { unstarted: true },
      }).kind,
    ).toBe("none");
  });

  it("reports a turn's end once, and the next one again", () => {
    const endedAt = after(60_000);
    const step = (told: Date | undefined) =>
      askStep({
        ask,
        endedAt,
        now: after(ASK_EXPIRES_MS * 2),
        started: true,
        told: { lastAt: told, unstarted: false },
      }).kind;
    expect(step(undefined)).toBe("ended");
    expect(step(after(61_000))).toBe("none");
    expect(step(after(30_000))).toBe("ended");
  });
});

describe("asks this computer made", () => {
  let rootDir: string;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "tasks-elsewhere-"));
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
      isFeatureOn: (feature) => feature === "other_computers",
      rootDir: WorkspaceDirSchema.parse(rootDir),
    });
    forgetChatFolders();
  });

  afterEach(async () => {
    for (const chatId of watchedAsks()) {
      unwatchAsks(chatId);
    }
    forgetChatFolders();
    await removeChatsDir(rootDir);
  });

  async function chatAsking(fields: Partial<TaskAsk> = {}): Promise<{
    chatId: Awaited<ReturnType<typeof chatFor>>;
    sessionId: StoreId.Session;
  }> {
    const sessionId = StoreId.newSessionId();
    const chatId = await chatFor(sessionId);
    await writtenIn(chatId);
    const forkedAt = (
      await ChatReads.messageIds({ chatId, sessionId })
    )._unsafeUnwrap()[0]!;
    const written = await ChatWrites.taskAsk(chatId, sessionId, {
      ...ask,
      forkedAt,
      from: getWorkspaceConfig().deviceId,
      id: StoreId.newSessionId(),
      ...fields,
    });
    expect(written.isOk()).toBe(true);
    return { chatId, sessionId };
  }

  it("watches again, after a launch, the chats with an ask still open", async () => {
    const open = await chatAsking();
    await chatAsking({ withdrawn: true });
    const old = await chatAsking();
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const dir = chatDir(old.chatId);
    for (const name of await fs.readdir(dir)) {
      await fs.utimes(path.join(dir, name), twoDaysAgo, twoDaysAgo);
    }

    console.log(
      "DBG",
      (await import("../record-folders")).chatIds(),
      await fs.readdir(chatDir(open.chatId)),
      getWorkspaceConfig().deviceId,
    );
    await watchAsksLeftOpen();

    expect(watchedAsks()).toEqual([open.chatId]);
  });

  it("tells the chat an ask has not started, once a few minutes have passed", async () => {
    const { chatId } = await chatAsking({ at: new Date() });
    const later = new Date(Date.now() + UNSTARTED_WAKE_MS);

    const news = await newsOfAsks(chatId, later);

    expect(news).toMatchObject([
      {
        event: {
          ended: "The other computer has not started it yet",
          status: "unstarted",
        },
        kind: "unstarted",
      },
    ]);
    expect(watchedAsks()).toEqual([chatId]);
  });

  it("tells the chat of a task's ended turn once", async () => {
    const id = StoreId.newSessionId();
    const { chatId } = await chatAsking({ device: DEVICE_B, id });
    await chatTaskFor(chatId, { sessionId: id });
    const createdAt = new Date();
    const messageId = StoreId.newMessageId();
    const written = await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: {
          createdAt,
          finishReason: "stop",
          finishedAt: createdAt,
          modelId: "test-model",
          providerId: "test-provider",
          sessionId: id,
        },
        parts: [],
        role: "assistant",
      },
      chatId,
    );
    if (written.isErr()) throw written.error;

    expect(await newsOfAsks(chatId)).toEqual([
      { kind: "ended", sessionId: id },
    ]);
    // Until the chat's note is written, as a runner whose clock is ahead
    // leaves it: said once all the same.
    expect(await newsOfAsks(chatId)).toEqual([]);
  });

  it("starts, at launch, a task asked of this computer within the hour", async () => {
    const here = getWorkspaceConfig().deviceId;
    const asked = { at: new Date(), device: here, from: DEVICE_B };
    const recent = await chatAsking(asked);
    const old = await chatAsking(asked);
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    const dir = chatDir(old.chatId);
    for (const name of await fs.readdir(dir)) {
      await fs.utimes(path.join(dir, name), twoHoursAgo, twoHoursAgo);
    }
    const start = vi.fn((chatId: string) => Promise.resolve(chatId));

    await startTasksLeftAskedHere(start);

    expect(start.mock.calls.map(([chatId]) => chatId)).toEqual([recent.chatId]);
  });
});
