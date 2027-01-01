import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { ChatReads } from "../../src/lib/chat-reads";
import { listChildTasks } from "../../src/lib/chat/children";
import {
  installChatRecords,
  writingChatRecords,
} from "../../src/lib/records/chat-records";
import { ChatIdSchema } from "../../src/schemas/chat-id";
import { installForScript, loadChatsForScript } from "./install-for-script";
import { seedWorkspace } from "./seed-workspace";
import { createStubPlaces } from "./stub-places";
import { loadWorkspaceFixture } from "./workspace-fixture";

let root = "";

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "script-chats-"));
});

afterEach(async () => {
  await writingChatRecords()?.dispose();
  installChatRecords(undefined);
  await fs.rm(root, { force: true, recursive: true });
});

it("lets a script read a workspace's chats and the tasks they started", async () => {
  await seedWorkspace({
    fixture: await loadWorkspaceFixture("documents"),
    home: path.join(root, "home"),
    userDataDir: root,
  });
  // A script starts in a process that has read no chat.
  await writingChatRecords()?.dispose();
  installChatRecords(undefined);

  installForScript(createStubPlaces({ rootDir: path.join(root, "workspace") }));
  await loadChatsForScript();

  const chatId = ChatIdSchema.parse("red-and-blue-squares");
  const [task] = await listChildTasks(chatId);
  const read = await ChatReads.sessions({ chatId, includeChildSessions: true });
  expect(task?.handle).toBe("t1");
  expect(read._unsafeUnwrap().map((session) => session.id)).toContain(task?.id);
});
