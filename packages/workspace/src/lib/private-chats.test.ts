import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema, WorkspaceDirSchema } from "../schemas/paths";
import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { ensureChat } from "./chat/chat-records";
import { initializeChat } from "./initialize-chat";
import { sweepPrivateSession } from "./private-chats";
import {
  chatDir,
  chatIds,
  chatIdsWithPrivate,
  forgetChat,
  forgetChatFolders,
  isPrivateChat,
  privateChatIds,
  resolveChat,
  wasPrivateChat,
} from "./record-folders";
import { writingChatRecords } from "./records/chat-records";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";

let rootDir: string;
let machineDir: string;

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "private-chats-"));
  machineDir = path.join(rootDir, "machine");
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(path.join(machineDir, "records")),
    rootDir: WorkspaceDirSchema.parse(path.join(rootDir, "workspace")),
    workFoldersDir: AbsolutePathSchema.parse(path.join(rootDir, "work")),
    workspaceMachineDir: AbsolutePathSchema.parse(machineDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  for (const id of [...chatIds(), ...privateChatIds()]) {
    await writingChatRecords()?.close(id);
    forgetChat(id);
  }
  forgetChatFolders();
  await fs.rm(rootDir, { force: true, recursive: true });
});

describe("private chats", () => {
  it("are kept apart from the chats every list reads, by where they are and never by their id", async () => {
    // A 1.x task kept its own name as its id, so a normal chat can look
    // like a private one.
    const lookalike = ChatIdSchema.parse("p-value-analysis");
    expect(
      (
        await initializeChat({
          chatId: lookalike,
          sessionId: StoreId.newSessionId(),
        })
      ).isOk(),
    ).toBe(true);
    const id = await ensureChat(StoreId.newSessionId(), "Plan a surprise", {
      private: true,
    });

    expect(isPrivateChat(id)).toBe(true);
    expect(isPrivateChat(lookalike)).toBe(false);
    expect(resolveChat(id)).toBe(id);
    expect(path.relative(machineDir, chatDir(id))).toBe(
      path.join("private", "chats", id),
    );
    expect(chatIds()).toEqual([lookalike]);
    expect(chatIdsWithPrivate().toSorted()).toEqual([id, lookalike].toSorted());

    forgetChat(id);
    expect(isPrivateChat(id)).toBe(false);
    // What outlives the chat still knows it was private.
    expect(wasPrivateChat(id)).toBe(true);
  });

  it("are swept at launch with their work folders, leaving every other work folder", async () => {
    const work = path.join(rootDir, "work");
    await fs.mkdir(path.join(machineDir, "private", "chats", "p-left"), {
      recursive: true,
    });
    await fs.mkdir(path.join(machineDir, "private", "drafts", "d1"), {
      recursive: true,
    });
    await fs.mkdir(path.join(work, "p-left"), { recursive: true });
    await fs.mkdir(path.join(work, "2026-12-15-kept-chat-ab12"), {
      recursive: true,
    });

    await sweepPrivateSession({ machineDir, workFoldersDir: work });

    expect(await fs.readdir(machineDir)).toEqual([]);
    expect(await fs.readdir(work)).toEqual(["2026-12-15-kept-chat-ab12"]);
  });
});
