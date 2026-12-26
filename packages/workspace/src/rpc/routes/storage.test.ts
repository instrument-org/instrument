import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatWrites } from "../../lib/chat-writes";
import { listChats } from "../../lib/chat/chats";
import {
  forgetChatFolders,
  resolveChat,
  sessionOfChat,
} from "../../lib/record-folders";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { workspaceLayout } from "../../lib/workspace-layout";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { chatFor } from "../../test/helpers/chat-record";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { type WorkspaceRPCContext } from "../base";
import { storage } from "./storage";

// The chat list asks the machine what is running; none runs in a test.
vi.mock(import("../../lib/chat/activity"), async (importOriginal) => ({
  ...(await importOriginal()),
  chatActivity: () => Promise.resolve({ running: [] }),
}));
vi.mock(import("../../lib/workspace-actor-ref"), () => ({
  getWorkspaceActorRef: () =>
    ({
      getSnapshot: () => ({
        context: { sessionRefsByChatId: { get: () => [] } },
      }),
    }) as never,
  setWorkspaceActorRef: vi.fn(),
}));

let root: string;

beforeEach(() => {
  createMockChatConfig(ChatIdSchema.parse(`storage-${Date.now()}`));
  root = fs.mkdtempSync(path.join(os.tmpdir(), "storage-route-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    chatsDir: AbsolutePathSchema.parse(workspaceLayout(root).chatsDir),
    rootDir: WorkspaceDirSchema.parse(root),
    trashItem: (target) => {
      fs.rmSync(target, { force: true, recursive: true });
      return Promise.resolve();
    },
    workFoldersDir: AbsolutePathSchema.parse(
      path.join(root, "machine", "work"),
    ),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  forgetChatFolders();
});

afterEach(async () => {
  fs.rmSync(root, { force: true, recursive: true });
});

function createContext(): WorkspaceRPCContext {
  return {
    workspaceConfig: getWorkspaceConfig(),
    // The storage routes never read the actor ref, so the cast spares the
    // test booting a workspace machine it would not use.
    workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
  };
}

/** A chat with its session saved and one message from the user. */
async function readableChat(named: string): Promise<ChatId> {
  const sessionId = StoreId.newSessionId();
  const id = await chatFor(sessionId, ChatIdSchema.parse(named));
  const saved = await ChatWrites.startSession(id, {
    createdAt: new Date(),
    id: sessionId,
  });
  expect(saved.isOk()).toBe(true);
  const messageId = StoreId.newMessageId();
  const said = await ChatWrites.saveMessageWithParts(
    {
      id: messageId,
      metadata: { createdAt: new Date(), sessionId },
      parts: [
        {
          metadata: {
            createdAt: new Date(),
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          text: "hello",
          type: "text",
        },
      ],
      role: "user",
    },
    id,
  );
  expect(said.isOk()).toBe(true);
  return id;
}

function recordFile(chatId: string, file: string) {
  return path.join(workspaceLayout(root).chatsDir, chatId, file);
}

async function seedBrokenChats() {
  await readableChat("2026-10-01-fine");
  // A damaged settings file beside the records hides nothing.
  await readableChat("2026-10-01-bad-settings");
  fs.writeFileSync(recordFile("2026-10-01-bad-settings", "settings.json"), "{");
  // A folder whose records name no conversation of its own.
  fs.mkdirSync(
    path.join(workspaceLayout(root).chatsDir, "2026-10-01-no-session"),
  );
  fs.writeFileSync(recordFile("2026-10-01-no-session", "settings.json"), "{");
  // A chat whose settings name a session no record of its folder holds.
  const lost = ChatIdSchema.parse("2026-10-01-no-record");
  fs.mkdirSync(path.join(workspaceLayout(root).chatsDir, lost), {
    recursive: true,
  });
  fs.writeFileSync(
    recordFile(lost, "settings.json"),
    JSON.stringify({ chatSessionId: StoreId.newSessionId() }),
  );
  fs.mkdirSync(path.join(workspaceLayout(root).chatsDir, "Not A Chat"));
  fs.mkdirSync(
    path.join(
      workspaceLayout(root).chatsDir,
      "2026-10-01-fine",
      "tasks",
      "Bad Task",
    ),
    {
      recursive: true,
    },
  );
  forgetChatFolders();
}

describe("storage.invalidFolders", () => {
  it("lists the chats the chat list leaves out, with why", async () => {
    await seedBrokenChats();

    const chats = await listChats();
    const invalid = await call(storage.invalidFolders.list, undefined, {
      context: createContext(),
    });

    expect(chats.map((chat) => chat.id).toSorted()).toEqual([
      "2026-10-01-bad-settings",
      "2026-10-01-fine",
    ]);
    expect(
      invalid
        .map(({ name, path: at, reason }) => ({
          at: path.relative(root, at).replaceAll(path.sep, "/"),
          name,
          reason,
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name)),
    ).toMatchInlineSnapshot(`
      [
        {
          "at": ".instrument/chats/2026-10-01-no-record",
          "name": "2026-10-01-no-record",
          "reason": "Its conversation can’t be read.",
        },
        {
          "at": ".instrument/chats/2026-10-01-no-session",
          "name": "2026-10-01-no-session",
          "reason": "It doesn’t have a conversation of its own.",
        },
        {
          "at": ".instrument/chats/Not A Chat",
          "name": "Not A Chat",
          "reason": "Its folder name isn’t one a chat can use.",
        },
      ]
    `);
  });

  it("trashes an unreadable chat with its work folder, and forgets it", async () => {
    await seedBrokenChats();
    const badDb = ChatIdSchema.parse("2026-10-01-no-record");
    expect(resolveChat(badDb) !== undefined).toBe(true);
    const work = path.join(root, "machine", "work", badDb);
    fs.mkdirSync(path.join(work, "work"), { recursive: true });

    await call(
      storage.invalidFolders.trash,
      { name: badDb },
      { context: createContext() },
    );
    const invalid = await call(storage.invalidFolders.list, undefined, {
      context: createContext(),
    });

    expect(
      fs.existsSync(path.join(workspaceLayout(root).chatsDir, badDb)),
    ).toBe(false);
    expect(fs.existsSync(work)).toBe(false);
    expect(invalid.map((folder) => folder.name)).not.toContain(badDb);
    expect(resolveChat(badDb) !== undefined).toBe(false);
    expect(sessionOfChat(badDb)).toBeUndefined();
  });

  it("refuses to trash a chat the list can read, or a path out of chats/", async () => {
    await seedBrokenChats();

    for (const name of ["2026-10-01-fine", "../tasks", "/"]) {
      await expect(
        call(
          storage.invalidFolders.trash,
          { name },
          { context: createContext() },
        ),
      ).rejects.toThrow();
    }
    expect(
      fs.existsSync(
        path.join(workspaceLayout(root).chatsDir, "2026-10-01-fine"),
      ),
    ).toBe(true);
  });
});

describe("storage.office", () => {
  it("shows the downloaded LibreOffice with its size, and removes it", async () => {
    const runtimeDir = AbsolutePathSchema.parse(path.join(root, "runtime"));
    setWorkspaceConfig({ ...getWorkspaceConfig(), runtimeDir });
    const context = createContext();
    expect(await call(storage.office.get, undefined, { context })).toBeNull();

    const program = path.join(runtimeDir, "office", "26.2.7.3", "program");
    fs.mkdirSync(program, { recursive: true });
    fs.writeFileSync(path.join(program, "soffice"), "x".repeat(1000));
    fs.mkdirSync(path.join(runtimeDir, "bin"), { recursive: true });
    fs.writeFileSync(path.join(runtimeDir, "bin", "soffice"), "#!/bin/sh\n");

    expect(await call(storage.office.get, undefined, { context })).toEqual({
      bytes: 1000,
      path: path.join(runtimeDir, "office"),
      version: "26.2.7.3",
    });
    expect(await call(storage.office.remove, undefined, { context })).toEqual({
      removed: true,
    });
    expect(await call(storage.office.get, undefined, { context })).toBeNull();
    expect(fs.existsSync(path.join(runtimeDir, "bin", "soffice"))).toBe(false);
  });
});
