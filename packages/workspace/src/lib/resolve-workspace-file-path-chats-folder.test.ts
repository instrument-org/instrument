import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ChatId } from "../schemas/chat-id";
import { AbsolutePathSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { ensureChat } from "./chat/chat-records";
import { resolveWorkspaceFilePaths } from "./resolve-workspace-file-path";
import { recordChatFolderMoves } from "./chats-folder/folder-moves";
import {
  closeRecordsCopies,
  localDevicesDir,
} from "./local-records/held-copies";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { workspacePlaces } from "./workspace-places";
import { workspaceLayout } from "./workspace-layout";

// A chat an earlier build kept a folder for under `Chats/`, whose messages
// name files there, read after a 2.0 beta's launch emptied `Chats/` into
// `Files/` (under another name where `Files/` had one of its own) and what
// the person sent into the chat's records.

describe("a path in a chat's folder under Chats/", () => {
  let chatId: ChatId;
  let rootDir: string;

  beforeEach(async () => {
    const config = getWorkspaceConfig();
    const places = workspacePlaces();
    setWorkspaceConfig({
      ...config,
      outputDir: AbsolutePathSchema.parse(places.rootDir),
    });
    rootDir = places.rootDir;
    chatId = await ensureChat(StoreId.newSessionId(), "Quiet dishwashers");
    const files = {
      [path.join(
        workspaceLayout(rootDir).chatsDir,
        chatId,
        "attachments",
        "manual.pdf",
      )]: "sent",
      [path.join(rootDir, "Files", "Quiet dishwashers 2", "notes.md")]:
        "from the chat",
      [path.join(rootDir, "Files", "Quiet dishwashers", "notes.md")]:
        "already there",
    };
    for (const [at, text] of Object.entries(files)) {
      await fs.mkdir(path.dirname(at), { recursive: true });
      await fs.writeFile(at, text);
    }
    await recordChatFolderMoves({
      moves: [
        { chat: chatId, from: "Quiet dishwashers", to: "Quiet dishwashers 2" },
      ],
      place: { device: places.deviceId, rootDir },
    });
  });

  afterEach(async () => {
    // The workspace outlives each test; what this one moved and recorded goes.
    closeRecordsCopies();
    await fs.rm(path.join(rootDir, "Files"), { force: true, recursive: true });
    for (const devicesDir of [
      workspaceLayout(rootDir).devicesDir,
      localDevicesDir(workspacePlaces().workspaceMachineDir),
    ]) {
      for (const device of await fs.readdir(devicesDir).catch(() => [])) {
        await fs.rm(path.join(devicesDir, device, "chatfoldermoves.jsonl"), {
          force: true,
        });
      }
    }
  });

  it.each([
    ["absolute", (root: string) => `${root}/Chats/Quiet dishwashers/notes.md`],
    ["in the workspace", () => "workspace:/Chats/Quiet dishwashers/notes.md"],
  ])(
    "opens the chat's file where a folder of its name was in Files/ (%s)",
    async (_label, spelled) => {
      const given = spelled(rootDir);
      const resolved = await resolveWorkspaceFilePaths({
        chatId,
        filePaths: [given],
      });

      const found = resolved.get(given);
      expect(found).toBe(
        path.join(rootDir, "Files", "Quiet dishwashers 2", "notes.md"),
      );
      expect(await fs.readFile(found ?? "", "utf8")).toBe("from the chat");
    },
  );

  it.each([
    [
      "absolute",
      (root: string) =>
        `${root}/Chats/Quiet dishwashers/attachments/manual.pdf`,
    ],
    [
      "in the workspace",
      () => "workspace:/Chats/Quiet dishwashers/attachments/manual.pdf",
    ],
  ])(
    "opens what the person sent in the chat's records (%s)",
    async (_label, spelled) => {
      const given = spelled(rootDir);
      const resolved = await resolveWorkspaceFilePaths({
        chatId,
        filePaths: [given],
      });

      expect(resolved.get(given)).toBe(
        path.join(
          workspaceLayout(rootDir).chatsDir,
          chatId,
          "attachments",
          "manual.pdf",
        ),
      );
    },
  );
});
