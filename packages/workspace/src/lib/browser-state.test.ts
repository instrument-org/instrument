import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TASKS_DIR_NAME } from "../constants";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { BLANK_PAGE_URL, recordVisitedHosts } from "./browser-state";
import { ChatReads } from "./chat-reads";
import { chatFor } from "../test/helpers/chat-record";

const sessionId = StoreId.newSessionId();

// A chat of its own per test: the records hold an open chat by its id, so a
// second chat under one name would still be writing into the folder the test
// before it took away.
let chats = 0;
let chatId: ChatId;
let root: string;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "browser-state-test-"));
  const tasksDir = path.join(root, TASKS_DIR_NAME);
  chatId = createMockChatConfigForDir(
    path.join(tasksDir, `browser-state-${++chats}`),
  ).chatId;
  // What a chat was last told is written into its session's log, so the chat
  // holds the session before anything is recorded for it.
  await chatFor(sessionId, chatId);
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

describe("browser state", () => {
  it("adds the hosts of a chat task's tabs, once each, newest last", async () => {
    /** The visit a command reports, with whatever refused the write raised. */
    async function visited(urls: string[]) {
      const recorded = await recordVisitedHosts({ sessionId, chatId, urls });
      if (recorded.isErr()) {
        throw recorded.error;
      }
    }

    expect(
      (await ChatReads.sites({ chatId, sessionId }))._unsafeUnwrap(),
    ).toEqual([]);
    await visited(["https://example.com/a"]);
    await visited([
      "https://example.org/a",
      BLANK_PAGE_URL,
      "file:///tmp/page.html",
      "https://example.com/b",
      "https://example.org/b",
    ]);

    expect(
      (await ChatReads.sites({ chatId, sessionId }))._unsafeUnwrap(),
    ).toEqual(["example.com", "example.org"]);
  });
});
