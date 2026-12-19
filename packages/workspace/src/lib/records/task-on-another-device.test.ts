import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ChatRecords } from "./chat-records";
import { historyOf } from "./fold";
import {
  assistantMessage,
  at,
  CHAT,
  DEVICE_A,
  DEVICE_B,
  messageId,
  sessionId,
  userMessage,
} from "./test-records";

/**
 * A task one device asks and another starts and runs: the running device
 * writes the task's header and messages into a log of its own, naming the
 * asking device's chat session as its parent, and both devices read the
 * task's history as the chat up to the fork, then the task's own.
 */

const CHAT_SESSION = sessionId(1);
const TASK = sessionId(2);

let chatsDir = "";
let asker: ChatRecords;
let runner: ChatRecords;

function records(device: typeof DEVICE_A) {
  return new ChatRecords({
    app: "0.0.0-test",
    device,
    dirOf: (chatId) => path.join(chatsDir, chatId),
    fsync: false,
  });
}

beforeEach(async () => {
  chatsDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "task-on-another-device-")),
  );
  asker = records(DEVICE_A);
  runner = records(DEVICE_B);
});

afterEach(async () => {
  await asker.dispose();
  await runner.dispose();
  await fs.rm(chatsDir, { force: true, recursive: true });
});

describe("a task started on another device", () => {
  it("inherits the asking device's chat up to the fork, read from either device", async () => {
    await asker.startSession(CHAT, { createdAt: at(0), id: CHAT_SESSION });
    await asker.appendMessage(
      CHAT,
      userMessage(CHAT_SESSION, messageId(1), at(1)),
    );
    await asker.appendMessage(
      CHAT,
      assistantMessage(CHAT_SESSION, messageId(2), at(2)),
    );
    // After the fork: the task must not inherit it.
    await asker.appendMessage(
      CHAT,
      userMessage(CHAT_SESSION, messageId(4), at(4)),
    );

    await runner.startSession(CHAT, {
      createdAt: at(3),
      forkedAt: messageId(2),
      handle: "t1",
      id: TASK,
      parent: CHAT_SESSION,
      startedAs: "Turn off Slack sounds",
    });
    await runner.appendMessage(CHAT, userMessage(TASK, messageId(3), at(3)));

    for (const reader of [asker, runner]) {
      // What the app's arrivals do as another device's files land.
      await reader.catchUp(CHAT);
      const { chat } = await reader.read(CHAT);
      const task = chat.sessions.find(({ id }) => id === TASK);
      expect(task?.parent).toBe(CHAT_SESSION);
      const history = historyOf(chat, TASK);
      expect(history.inherited.map(({ id }) => id)).toEqual([
        messageId(1),
        messageId(2),
      ]);
      expect(history.own.map(({ id }) => id)).toEqual([messageId(3)]);
    }
  });

  it("reaches the running device as the asking device last wrote it", async () => {
    await asker.startSession(CHAT, { createdAt: at(0), id: CHAT_SESSION });
    await asker.appendMessage(
      CHAT,
      userMessage(CHAT_SESSION, messageId(1), at(1)),
    );
    const ask = {
      at: at(2),
      device: DEVICE_B,
      from: DEVICE_A,
      id: "ask-1",
      kind: "task",
      task: {
        brief: "Turn off Slack sounds.",
        forkedAt: messageId(1),
        handle: "t1",
        session: TASK,
        title: "Turn off Slack sounds",
      },
    };
    await asker.deviceAsk(CHAT, CHAT_SESSION, ask);
    await asker.deviceAsk(CHAT, CHAT_SESSION, { ...ask, withdrawn: true });

    // Unheld on this device until something reads it.
    await runner.read(CHAT);
    await runner.catchUp(CHAT);
    const { chat } = await runner.read(CHAT);
    expect(
      chat.sessions.find(({ id }) => id === CHAT_SESSION)?.deviceAsks,
    ).toEqual([{ ...ask, withdrawn: true }]);
  });
});
