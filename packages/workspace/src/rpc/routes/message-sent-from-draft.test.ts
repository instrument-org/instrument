import { call } from "@orpc/server";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

import { ChatWrites } from "../../lib/chat-writes";
import { forgetChatFolders } from "../../lib/record-folders";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { type WorkspaceRPCContext } from "../base";
import { message } from "./message";

let rootDir: string;

const context: WorkspaceRPCContext = {
  workspaceConfig: getWorkspaceConfig(),
  // The route reads the records alone.
  workspaceRef: {} as WorkspaceRPCContext["workspaceRef"],
};

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "message-from-draft-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await removeChatsDir(rootDir);
});

it("says whether the session has a message from the draft", async () => {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId);
  const createdAt = new Date();
  const messageId = StoreId.newMessageId();
  (
    await ChatWrites.saveMessageWithParts(
      {
        id: messageId,
        metadata: { createdAt, fromDraft: "draft-1", sessionId },
        parts: [
          {
            metadata: {
              createdAt,
              id: StoreId.newPartId(),
              messageId,
              sessionId,
            },
            text: "Plan the garden beds.",
            type: "text",
          },
        ],
        role: "user",
      },
      id,
    )
  )._unsafeUnwrap();
  const sent = (draftId: string) =>
    call(message.sentFromDraft, { draftId, id, sessionId }, { context });

  expect(await sent("draft-1")).toBe(true);
  expect(await sent("draft-2")).toBe(false);
});
