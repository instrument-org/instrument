import fs from "node:fs";
import path from "node:path";

import {
  HANDOFF_NOTES_FILE_NAME,
  HANDOFF_NOTES_FOLDER_NAME,
  CHAT_FOLDER_NAMES,
} from "../../constants";
import { ChatIdSchema } from "../../schemas/chat-id";
import { BLOBS_FOLDER_NAME } from "../records/blobs";
import { DEVICE_ID_PATTERN, type DeviceId } from "../records/device-id";
import { parseRecordFileName } from "../records/file-names";
import {
  type CopiedKind,
  type CopiedLayout,
  isTemporaryName,
} from "./records-copy";

/**
 * How the copier keeps a chat's record folder (`chat-records.md`): what
 * each kind of file in it is, who writes it, and how it changes.
 *
 * - Logs and settings files are appended to by the device their name
 *   carries, and a sync engine's copy of one is read like another device's.
 * - `state.<device>.json` and `notes/<session>.<device>.md` are rewritten
 *   whole by their device; `handoff-notes.md`, an earlier build's notes for
 *   the whole chat, is only taken in.
 * - What is in `blobs/` and `attachments/` is written once and never
 *   changed, so whichever side lacks a file gets it.
 */
export function chatKinds(device: DeviceId): CopiedKind[] {
  const ownDevice = (name: string) => name.split(".").at(-2) === device;
  return [
    {
      covers: (name) => parseRecordFileName(name) !== undefined,
      diverged: "set-aside",
      folder: "",
      id: "chat-records",
      isOwn: (name) => {
        const parsed = parseRecordFileName(name);
        return parsed?.device === device && parsed.copy === undefined;
      },
    },
    {
      covers: (name) => STATE_NAME.test(name),
      diverged: "set-aside",
      folder: "",
      id: "chat-state",
      isOwn: ownDevice,
      mode: "whole",
    },
    {
      covers: (name) => NOTES_NAME.test(name),
      diverged: "set-aside",
      folder: HANDOFF_NOTES_FOLDER_NAME,
      id: "chat-notes",
      isOwn: ownDevice,
      mode: "whole",
    },
    {
      covers: (name) => name === HANDOFF_NOTES_FILE_NAME,
      diverged: "set-aside",
      folder: "",
      id: "chat-handoff-notes",
      isOwn: () => false,
      mode: "whole",
    },
    {
      covers: notHidden,
      diverged: "set-aside",
      folder: BLOBS_FOLDER_NAME,
      id: "chat-blobs",
      isOwn: () => false,
      mode: "once",
    },
    {
      // What a person sent, their hidden and system files (`.env`,
      // `.DS_Store`) included.
      covers: (name) => !name.split("/").some(isTemporaryName),
      diverged: "set-aside",
      folder: CHAT_FOLDER_NAMES.attachments,
      id: "chat-attachments",
      isOwn: () => false,
      keepsSystemFiles: true,
      mode: "once",
      nested: true,
    },
  ];
}

const STATE_NAME = new RegExp(`^state\\.${DEVICE_ID_PATTERN}\\.json$`);
const NOTES_NAME = new RegExp(`^[^.]+\\.${DEVICE_ID_PATTERN}\\.md$`);

/** A name no temporary file, system file or other hidden file has: a blob's never begins with a dot. */
function notHidden(name: string): boolean {
  return !name.split("/").some((part) => part.startsWith("."));
}

/**
 * A folder per chat. A chat new to this computer is taken in under
 * `arriving/` and moved into the local chats folder once nothing of its
 * logs, settings, state and notes is still to come; its blobs and
 * attachments may follow it there. The copier never makes a chat's folder
 * in the local chats folder by writing into it, so one trashed as a look
 * takes a file into it stays gone. A chat with a `trashed/` note is left
 * alone. A chat the workspace folder no longer lists, once sent or taken
 * in, is gone from the local copy too.
 */
export function chatsLayout({
  arrivingDir,
  chatsDir,
  onLookedAt = () => undefined,
  trashedDir,
}: {
  arrivingDir: string;
  chatsDir: string;
  /** Told once a look went through a chat, whether some file of it is still to come. */
  onLookedAt?: (chat: string, behind: boolean) => void;
  trashedDir: string;
}): CopiedLayout {
  const placed = (chat: string) => path.join(chatsDir, chat);
  const arriving = (chat: string) => path.join(arrivingDir, chat);
  return {
    followsRemoval: true,
    isGroup: (name) => ChatIdSchema.safeParse(name).success,
    listed: async (chats) => {
      // A chat that went from the folder before it had all arrived.
      for (const chat of await fs.promises
        .readdir(arrivingDir)
        .catch(() => [])) {
        if (!chats.has(chat)) {
          await fs.promises.rm(arriving(chat), {
            force: true,
            recursive: true,
          });
        }
      }
    },
    localGroupDir: (chat) =>
      fs.existsSync(placed(chat)) ? placed(chat) : arriving(chat),
    lookedAt: async (chat, behind) => {
      onLookedAt(chat, behind.any);
      if (
        behind.records ||
        fs.existsSync(path.join(trashedDir, chat)) ||
        !(await isDir(arriving(chat)))
      ) {
        return;
      }
      if (await isDir(placed(chat))) {
        // Made here meanwhile: the next look takes every file of it into
        // the chat, where its files go now.
        await fs.promises.rm(arriving(chat), { force: true, recursive: true });
        return;
      }
      await fs.promises.mkdir(chatsDir, { recursive: true });
      await fs.promises.rename(arriving(chat), placed(chat));
    },
    passesOver: (chat) => fs.existsSync(path.join(trashedDir, chat)),
    placedWhole: true,
    writesIn: () => true,
  };
}

async function isDir(dir: string): Promise<boolean> {
  return (
    (await fs.promises.stat(dir).catch(() => undefined))?.isDirectory() ?? false
  );
}
