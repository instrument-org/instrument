import ms from "ms";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { chatTaskFor } from "../../test/helpers/chat-task";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { withTestRecords } from "../../test/helpers/with-test-records";
import { forgetChatFolders } from "../record-folders";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { noteConnection, resetConnectionDrops } from "../connection-drops";
import { startConnectionWait } from "../connection-wait";
import { chatActivity, waitsLongOffline } from "./activity";

const atWork = vi.hoisted(() => new Set<string>());

// Which sessions have a live agent, which no machine runs here to say.
vi.mock(import("../workspace-ref"), async (importOriginal) => ({
  ...(await importOriginal()),
  getWorkspaceRef: () =>
    recordingWorkspace({
      state: {
        sessionRefsByChatId: {
          get: () =>
            [...atWork].map((sessionId) => ({
              getSnapshot: () => ({
                context: { sessionId, whenDone: [] },
                tags: new Set(["agent.alive"]),
              }),
            })),
        },
      },
    }),
}));

withTestRecords();

let rootDir: string;

beforeEach(async () => {
  rootDir = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "chat-activity-")),
  );
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  atWork.clear();
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

it("lists the tasks at work oldest first, whichever of them wrote last", async () => {
  const chatId = await chatFor(StoreId.newSessionId());
  const at = (minute: number) => new Date(Date.UTC(2026, 8, 16, 12, minute));
  const started = await chatTaskFor(chatId, {
    createdAt: at(1),
    title: "First",
    updatedAt: at(1),
  });
  const wroteLast = await chatTaskFor(chatId, {
    createdAt: at(2),
    title: "Second",
    updatedAt: at(9),
  });
  atWork.add(started);
  atWork.add(wroteLast);

  const { running } = await chatActivity(chatId);
  expect(running.map((task) => task.title)).toEqual(["First", "Second"]);
});

it("reads as long offline only once every agent at work has waited for the connection a while", async () => {
  const chatId = await chatFor(StoreId.newSessionId());
  const [waiting, building] = [StoreId.newSessionId(), StoreId.newSessionId()];
  vi.useFakeTimers();
  try {
    noteConnection(false);
    startConnectionWait(waiting);
    atWork.add(waiting);
    atWork.add(building);
    vi.advanceTimersByTime(ms("4 minutes"));
    atWork.delete(building);
    expect(waitsLongOffline(chatId)).toBe(false);

    vi.advanceTimersByTime(ms("1 minute"));
    expect(waitsLongOffline(chatId)).toBe(true);
    // Another of its agents works on with no internet.
    atWork.add(building);
    expect(waitsLongOffline(chatId)).toBe(false);

    atWork.delete(building);
    noteConnection(true);
    expect(waitsLongOffline(chatId)).toBe(false);
  } finally {
    resetConnectionDrops();
    vi.useRealTimers();
  }
});
