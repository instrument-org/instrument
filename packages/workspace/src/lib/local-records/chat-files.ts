import { randomBytes } from "node:crypto";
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
import { mayKeepListed } from "../records/deletion";
import { parseRecordFileName } from "../records/file-names";
import { isRecord } from "../is-record";
import {
  type CopiedKind,
  type CopiedLayout,
  isTemporaryName,
  mergeFolderKeepingBoth,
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
 * takes a file into it stays gone. A chat with a `trashed/` or a `removing/`
 * note is left alone. A chat the workspace folder no longer lists, once sent
 * or taken in, is moved out of the local copy, and out of `arriving/` too,
 * where a chat put back can have lines written here that were never sent; but
 * not one with a message or a put back never sent (`staysFor`), which is sent
 * whole again, nor one some computer purged: that is held (`isHeld`), or stays here
 * (`staysHere`). Nor where the workspace folder is missing or lost most of
 * its chats at once (`RecordsCopy`).
 */
export function chatsLayout({
  arrivingDir,
  chatsDir,
  goneFromFolder,
  isHeld = () => false,
  onLookedAt = () => undefined,
  onPlaced = () => undefined,
  removingDir,
  staysHere = () => false,
  trashedDir,
}: Pick<CopiedLayout, "goneFromFolder" | "isHeld" | "staysHere"> & {
  arrivingDir: string;
  chatsDir: string;
  /** Told once a look went through a chat, whether some file of it is still to come. */
  onLookedAt?: (chat: string, behind: boolean) => void;
  /** Told as a chat new to this computer is moved into the local chats folder. */
  onPlaced?: (chat: string) => void;
  removingDir: string;
  trashedDir: string;
}): CopiedLayout {
  const isLeaving = (chat: string) =>
    fs.existsSync(path.join(trashedDir, chat)) ||
    fs.existsSync(path.join(removingDir, chat));
  const placed = (chat: string) => path.join(chatsDir, chat);
  const arriving = (chat: string) => path.join(arrivingDir, chat);
  return {
    arriving: () => fs.promises.readdir(arrivingDir).catch(() => []),
    followsRemoval: true,
    goneFromFolder,
    isGroup: (name) => ChatIdSchema.safeParse(name).success,
    isHeld,
    localGroupDir: (chat) =>
      fs.existsSync(placed(chat)) ? placed(chat) : arriving(chat),
    lookedAt: async (chat, behind) => {
      onLookedAt(chat, behind.any);
      if (
        behind.records ||
        isHeld(chat) ||
        isLeaving(chat) ||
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
      onPlaced(chat);
    },
    passesOver: isLeaving,
    placedWhole: true,
    staysFor,
    staysHere,
    writesIn: () => true,
  };
}

/**
 * Whether lines of this device's never sent keep a chat whose folder an older
 * build took out: a message of the person's or a put back in the chat's own
 * session, which whoever deleted the chat had not seen. A task's messages are
 * the chat's to it, not the person's.
 */
function staysFor(
  name: string,
  first: Uint8Array,
  unsent: Uint8Array,
): boolean {
  return (
    parseRecordFileName(name)?.kind === "log" &&
    linesOf(first)[0]?.parent === undefined &&
    linesOf(unsent).some((value) => mayKeepListed({ value }))
  );
}

/** Each line that is a record, as its JSON says it. */
function linesOf(bytes: Uint8Array): Record<string, unknown>[] {
  return Buffer.from(bytes)
    .toString("utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        const value: unknown = JSON.parse(line);
        return isRecord(value) ? [value] : [];
      } catch {
        return [];
      }
    });
}

async function isDir(dir: string): Promise<boolean> {
  return (
    (await fs.promises.stat(dir).catch(() => undefined))?.isDirectory() ?? false
  );
}

/**
 * Where a put back moves a folder of a chat made while the chat was in the
 * Trash, until it merges it into the one put back: a temporary name in the
 * chats folder, which the copier passes over.
 */
export function putBackAsideDir(chatsDir: string, chat: string): string {
  return path.join(chatsDir, `.${chat}.${randomBytes(4).toString("hex")}.tmp`);
}

/**
 * Merges a folder `putBackAsideDir` names into the chat's folder, losing
 * nothing of either; where a file differs, the chat's is kept in
 * `asides/chats/<id>/` beside the local copy.
 */
export async function mergePutBackAside(
  chatsDir: string,
  chat: string,
  aside: string,
): Promise<void> {
  await mergeFolderKeepingBoth(aside, path.join(chatsDir, chat), {
    asidesDir: path.join(
      path.dirname(chatsDir),
      "asides",
      path.basename(chatsDir),
      chat,
    ),
    isLog: (name) => parseRecordFileName(name) !== undefined,
  });
}

/**
 * Finishes each put back the app ended in the middle of (of `only`, given
 * one): a folder `putBackAsideDir` named that is still there is merged
 * into its chat where the chat is in the local copy, and moved back as the
 * chat's folder where it is not. Answers the chats, each in the local copy
 * again.
 */
export async function finishPutBackAsides(
  chatsDir: string,
  only?: string,
): Promise<string[]> {
  const finished: string[] = [];
  const entries = await fs.promises
    .readdir(chatsDir, { withFileTypes: true })
    .catch(() => []);
  for (const entry of entries) {
    const chat = PUT_BACK_ASIDE.exec(entry.name)?.[1];
    if (
      !entry.isDirectory() ||
      chat === undefined ||
      !ChatIdSchema.safeParse(chat).success ||
      (only !== undefined && chat !== only)
    ) {
      continue;
    }
    const aside = path.join(chatsDir, entry.name);
    if (await isDir(path.join(chatsDir, chat))) {
      await mergePutBackAside(chatsDir, chat, aside);
    } else {
      await fs.promises.rename(aside, path.join(chatsDir, chat));
    }
    finished.push(chat);
  }
  return finished;
}

const PUT_BACK_ASIDE = /^\.(.+)\.[0-9a-f]{8}\.tmp$/;
