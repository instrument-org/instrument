import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { readJsonRecord, updateJsonRecord } from "../json-record-file";
import { DEVICE_ID_PATTERN } from "../records/device-id";
import { storeFolders, type WorkspacePlace } from "../synced-store/held-stores";
import { SyncedFold } from "../synced-store/synced-fold";
import { openSyncedStore } from "../synced-store/synced-store";
import { isSyncedFileName } from "../synced-store/synced-record";

/**
 * Where each folder an earlier build kept under `Chats/` went when that
 * folder was emptied into `Files/`, so a path an older chat's messages name
 * in `Chats/<name>/` opens the file where it is now.
 *
 * A synced store (`.instrument/devices/<device>/chatfoldermoves.jsonl`), one
 * key per folder by its old name: every computer sharing the workspace reads
 * what the computer that moved a folder wrote, and two computers that each
 * moved some never write the same file.
 */
const DOMAIN = "chatfoldermoves";
const KEY_PREFIX = "move/";

/** Where one folder went. */
export interface ChatFolderMove {
  /** The chat whose folder it was, where that was known. */
  chat?: ChatId;
  /** Its name under `Chats/`. */
  from: string;
  /** Its name under `Files/`. */
  to: string;
}

const MoveSchema = z.object({
  chat: ChatIdSchema.optional(),
  to: z.string().min(1),
});

/** Records the folders moved, in this device's file of the store. */
export async function recordChatFolderMoves({
  moves,
  place,
}: {
  moves: readonly ChatFolderMove[];
  place: WorkspacePlace;
}): Promise<void> {
  if (moves.length === 0) {
    return;
  }
  const store = await openSyncedStore({
    ...storeFolders(DOMAIN, place),
    device: place.device,
    domain: DOMAIN,
    watch: false,
  });
  try {
    await store.apply(
      moves.map(({ chat, from, to }) => ({
        key: keyOf(from),
        t: "set",
        value: chat === undefined ? { to } : { chat, to },
      })),
    );
  } finally {
    store.close();
  }
}

/**
 * The moves of one sweep of `Chats/`, held in the machine folder
 * (`chat-folder-moves.json`, by each folder's old name) until
 * `recordHeldChatFolderMoves` writes them into the store: the sweep runs
 * before the copier, when no synced store can be opened.
 */
export interface ChatFolderMovesWriter {
  /** Takes back where a folder was to go, when it stayed where it was. */
  forget(from: string): Promise<void>;
  record(moves: readonly ChatFolderMove[]): Promise<void>;
}

export function holdChatFolderMoves(machineDir: string): ChatFolderMovesWriter {
  const file = heldMovesFile(machineDir);
  return {
    forget: async (from) => {
      await updateJsonRecord(file, () => ({
        [from.normalize("NFC")]: undefined,
      }));
    },
    record: async (moves) => {
      await updateJsonRecord(file, () =>
        Object.fromEntries(
          moves.map(({ chat, from, to }) => [
            from.normalize("NFC"),
            chat === undefined ? { to } : { chat, to },
          ]),
        ),
      );
    },
  };
}

/**
 * Writes the moves a sweep of `Chats/` held into this device's file of the
 * store, and lets the held file go. Answers how many there were.
 */
export async function recordHeldChatFolderMoves({
  machineDir,
  place,
}: {
  machineDir: string;
  place: WorkspacePlace;
}): Promise<number> {
  const file = heldMovesFile(machineDir);
  const read = await readJsonRecord(file);
  if (read.kind === "missing") {
    return 0;
  }
  if (read.kind === "unreadable") {
    throw read.cause;
  }
  const moves = Object.entries(read.record).flatMap(([from, value]) => {
    const parsed = MoveSchema.safeParse(value);
    return parsed.success ? [{ ...parsed.data, from }] : [];
  });
  await recordChatFolderMoves({ moves, place });
  await fs.rm(file, { force: true });
  return moves.length;
}

function heldMovesFile(machineDir: string): string {
  return path.join(machineDir, WORKSPACE_MACHINE_ENTRIES.chatFolderMoves);
}

function keyOf(from: string): string {
  return `${KEY_PREFIX}${from.normalize("NFC")}`;
}

/**
 * Every folder moved out of `Chats/`, by its old name, as every device's
 * file of the store says in the local copy, which takes in what the
 * workspace folder has meanwhile. Empty where none was, which is one
 * listing of the devices folder.
 */
export async function readChatFolderMoves(
  place: WorkspacePlace,
): Promise<Map<string, ChatFolderMove>> {
  const { copy, devicesDir } = storeFolders(DOMAIN, place);
  void copy?.records.takeIn([copy.kind]);
  const fold = new SyncedFold();
  const device = new RegExp(`^${DEVICE_ID_PATTERN}$`);
  for (const folder of await namesIn(devicesDir)) {
    if (!device.test(folder)) {
      continue;
    }
    for (const name of await namesIn(path.join(devicesDir, folder))) {
      if (!isSyncedFileName(name, DOMAIN)) {
        continue;
      }
      const file = path.join(devicesDir, folder, name);
      const bytes = await fs.readFile(file).catch(() => undefined);
      if (bytes !== undefined) {
        fold.add(file, bytes);
      }
    }
  }
  const moves = new Map<string, ChatFolderMove>();
  for (const [key, value] of fold.entries(KEY_PREFIX)) {
    const parsed = MoveSchema.safeParse(value);
    if (parsed.success) {
      const from = key.slice(KEY_PREFIX.length);
      moves.set(from, { ...parsed.data, from });
    }
  }
  return moves;
}

async function namesIn(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}
