import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { ChatWrites } from "../chat-writes";
import { forgetChatFolders } from "../record-folders";
import { chatRecords } from "../records/chat-records";
import { DEVICE_B } from "../records/test-records";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { heldAfterWake, WAKE_HOLD_MS, watchForSleep } from "./wake-hold";

let rootDir: string;
let stopWatching: () => void;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "wake-hold-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
  vi.useFakeTimers({
    toFake: [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
    ],
  });
  stopWatching = watchForSleep();
});

afterEach(async () => {
  stopWatching();
  vi.useRealTimers();
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

/** A chat whose newest turn here is one a message of `from`'s asked for, or its own. */
async function chatRunning({ asked }: { asked: boolean }) {
  const sessionId = StoreId.newSessionId();
  const chatId = await chatFor(sessionId);
  const id = StoreId.newMessageId();
  if (asked) {
    await ChatWrites.deviceAsk(chatId, sessionId, {
      at: new Date(),
      device: chatRecords().device,
      from: DEVICE_B,
      id: "ask-1",
      kind: "turn",
      turn: { message: StoreId.newMessageId() },
    });
  }
  const saved = await ChatWrites.saveMessageWithParts(
    {
      id,
      metadata: {
        createdAt: new Date(),
        sessionId,
        ...(asked ? { turnAsk: "ask-1" } : {}),
      },
      parts: [],
      role: "user",
    },
    chatId,
  );
  if (saved.isErr()) throw saved.error;
  return chatId;
}

/** When the chat's next step started, in ms from now, with the clock run on by `by`. */
async function startsAfter(
  chatId: Awaited<ReturnType<typeof chatRunning>>,
  signal = new AbortController().signal,
) {
  const from = Date.now();
  let at: number | undefined;
  const held = heldAfterWake(chatId, signal).then(() => {
    at = Date.now() - from;
  });
  while (at === undefined && Date.now() - from <= 2 * WAKE_HOLD_MS) {
    // The reads the hold makes are real file work.
    await new Promise((resolve) => setImmediate(resolve));
    if (at === undefined && vi.getTimerCount() > 1) {
      await vi.advanceTimersByTimeAsync(1000);
    }
  }
  await held;
  return at;
}

/** The computer sleeps: its clock moves on and its timers do not. */
const sleeps = () => vi.setSystemTime(Date.now() + 30 * 60 * 1000);

describe("a step after this computer slept", () => {
  it("waits a while in a turn another device asked for, and only then", async () => {
    const chatId = await chatRunning({ asked: true });
    expect(await startsAfter(chatId)).toBe(0);

    sleeps();

    expect(await startsAfter(chatId)).toBe(WAKE_HOLD_MS);
    expect(await startsAfter(chatId)).toBe(0);
  });

  it("starts at once in a turn of this computer's own", async () => {
    const chatId = await chatRunning({ asked: false });

    sleeps();

    expect(await startsAfter(chatId)).toBe(0);
  });

  it("ends as the turn is stopped", async () => {
    const chatId = await chatRunning({ asked: true });
    const turn = new AbortController();
    sleeps();
    setTimeout(() => turn.abort(), 3000);

    expect(await startsAfter(chatId, turn.signal)).toBe(3000);
  });
});
