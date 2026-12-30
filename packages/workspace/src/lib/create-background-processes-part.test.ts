import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ChatReads } from "./chat-reads";
import { TASKS_DIR_NAME } from "../constants";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import {
  handOverBackgroundProcesses,
  killSessionBackgroundProcesses,
  noteJobsHandedTo,
  promoteBackgroundProcess,
  startBackgroundRun,
} from "./background-processes";
import { createBackgroundProcessesPart } from "./create-background-processes-part";
import { chatFor } from "../test/helpers/chat-record";
import { writeMessage } from "../test/helpers/told-history";

// A chat of its own per test: the records hold an open chat by its id, so a
// second chat under one name would still be writing into the folder the test
// before it took away.
let chats = 0;
let root: string;
let sessionId: StoreId.Session;
let chatId: ChatId;

/** The note the next message carries, written with it as a turn does. */
async function makePart() {
  const part = await createBackgroundProcessesPart({
    chatId,
    history: (await ChatReads.history({ chatId, sessionId }))._unsafeUnwrap(),
    createdAt: new Date(),
    messageId: StoreId.newMessageId(),
    sessionId,
  });
  await writeMessage(chatId, sessionId, "user", [part]);
  return part;
}

/**
 * A run that never finishes on its own but does settle when stopped, which is
 * what a real killed subprocess does: execa rejects once the child is gone.
 */
function startRunning(command: string) {
  const handle = startBackgroundRun({
    callerSignal: new AbortController().signal,
    command,
    run: ({ signal }) =>
      new Promise<{ exitCode: number; output: string }>((_, reject) => {
        signal.addEventListener(
          "abort",
          () => {
            reject(new Error("aborted"));
          },
          { once: true },
        );
      }),
  });
  const promoted = promoteBackgroundProcess({ handle, sessionId, chatId });
  if ("error" in promoted) {
    throw new Error(promoted.error);
  }
  return promoted.info;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "bg-part-test-"));
  chatId = createMockChatConfigForDir(
    path.join(root, TASKS_DIR_NAME, `background-processes-part-${++chats}`),
  ).chatId;
  sessionId = StoreId.newSessionId();
  // What a session was last told is read from its own history, so the chat
  // holds the session before any of it is written.
  await chatFor(sessionId, chatId);
});

afterEach(async () => {
  await killSessionBackgroundProcesses(sessionId);
  await fs.rm(root, { force: true, recursive: true });
});

describe("createBackgroundProcessesPart", () => {
  it("says nothing when the session has never had one", async () => {
    expect(await makePart()).toBeUndefined();
  });

  it("names what is running the first time it is asked", async () => {
    const info = startRunning("node work/server.js");

    const part = await makePart();
    expect(part?.type).toBe("data-backgroundProcesses");
    if (part?.type !== "data-backgroundProcesses") {
      throw new Error("expected a background processes part");
    }
    expect(part.data.running.map(({ id: runningId }) => runningId)).toEqual([
      info.id,
    ]);
    expect(part.data.ended).toEqual([]);
  });

  it("stays quiet on a later turn when the same set is still running", async () => {
    startRunning("node work/server.js");
    await makePart();

    // Durations move on their own, and restating them every turn would spend
    // context on something the agent has no reason to doubt.
    expect(await makePart()).toBeUndefined();
  });

  it("reports what went away, which is what a restart looks like", async () => {
    const info = startRunning("node work/server.js");
    await makePart();

    // Whatever ended it -- a kill, a quit, the age cap -- the session was last
    // told this was running, and that is now false.
    await killSessionBackgroundProcesses(sessionId);

    const part = await makePart();
    if (part?.type !== "data-backgroundProcesses") {
      throw new Error("expected a background processes part");
    }
    expect(part.data.running).toEqual([]);
    expect(part.data.ended.map(({ id: endedId }) => endedId)).toEqual([
      info.id,
    ]);
  });

  it("says nothing of a process handed to a task, which went on running there", async () => {
    const info = startRunning("node work/server.js");
    await makePart();
    const task = StoreId.newSessionId();
    handOverBackgroundProcesses({
      from: sessionId,
      ids: [info.id],
      to: task,
      toChatId: chatId,
    });
    noteJobsHandedTo(sessionId, [info.id], "t1");

    try {
      expect(await makePart()).toBeUndefined();
    } finally {
      await killSessionBackgroundProcesses(task);
    }
  });

  it("stops mentioning a process once its ending has been reported", async () => {
    startRunning("node work/server.js");
    await makePart();
    await killSessionBackgroundProcesses(sessionId);
    await makePart();

    expect(await makePart()).toBeUndefined();
  });
});
