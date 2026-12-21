import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { forgetChatFolders } from "../record-folders";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { stopChat } from "./stop-chat";

const workspaceRef = vi.hoisted(
  () =>
    ({
      getSnapshot: () => ({ context: { sessionRefsByChatId: new Map() } }),
      send: () => {},
    }) as never,
);

vi.mock(import("../workspace-actor-ref"), () => ({
  getWorkspaceActorRef: () => workspaceRef,
  setWorkspaceActorRef: vi.fn(),
}));

vi.mock(import("./tasks-elsewhere"), async (importOriginal) => ({
  ...(await importOriginal()),
  taskAsks: () => Promise.reject(new Error("unreadable records")),
}));

vi.mock(import("./turns-elsewhere"), async (importOriginal) => ({
  ...(await importOriginal()),
  askTurnStopElsewhere: () => Promise.reject(new Error("unreadable records")),
}));

describe("stopChat when tasks on other computers can't be read", () => {
  it("still stops the chat", async () => {
    const rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "stop-chat-"));
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
      rootDir: WorkspaceDirSchema.parse(rootDir),
    });
    forgetChatFolders();
    try {
      const chatId = await chatFor(StoreId.newSessionId());
      const captured: unknown[] = [];
      await expect(
        stopChat(chatId, {
          captureException: (error) => captured.push(error),
          workspaceRef,
        }),
      ).resolves.not.toThrow();
      // The task asks and the chat's own turn asked elsewhere.
      expect(captured).toHaveLength(2);
    } finally {
      forgetChatFolders();
      await removeChatsDir(rootDir);
    }
  });
});
