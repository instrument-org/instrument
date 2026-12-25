import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { type ChatId } from "../schemas/chat-id";
import { type MadeOver } from "./records/deletion";
import { type DeviceId } from "./records/device-id";
import { DateSchema, LogStemSchema } from "./records/record";
import { isSyncedFileName } from "./synced-store/synced-record";
import { SyncedFold } from "./synced-store/synced-fold";

/**
 * The `purged` store: a line for every chat whose folders a computer removed
 * for good, saying what that computer had read of it. The chat's own delete
 * went with its files, so on every other computer, and for a copy that turns
 * up later, this is what still says the chat was deleted and over what
 * (`records/deletion.ts`): a message the purger never read is in nobody's
 * entry, and brings the chat back.
 *
 * Each computer has a key of its own for a chat it purged, so no entry
 * replaces another's, and none is ever removed. The key holds a hash of the
 * chat's id, which carries the first words of the chat.
 *
 * It is written through `heldStore`, and read here from the files in the
 * devices folder: the copier reads it in a process of its own, and the chat
 * index as the app starts, before anything may wait on the workspace folder.
 */
const PurgeSchema = z.object({
  /** The `archived` line that stood, where there was one. */
  archived: z.object({ at: DateSchema }).optional(),
  /** The last `seq` it had read of every log of the chat's own session. */
  read: z.record(LogStemSchema, z.number().int().nonnegative()),
});

/** Every purge of every chat, by the chat's part of its key (`purgedKey`). */
export type Purges = ReadonlyMap<string, readonly MadeOver[]>;

export const NO_PURGES: Purges = new Map();

/** The part of a key that names the chat. */
export function purgedChatKey(chat: ChatId): string {
  return createHash("sha256").update(chat).digest("base64url");
}

/** The key of one computer's entry for a chat it purged. */
export function purgedKey(chat: ChatId, device: DeviceId): string {
  return `${purgedChatKey(chat)}/${device}`;
}

/** What the purges of one chat had read. */
export function purgesOf(purges: Purges, chat: ChatId): readonly MadeOver[] {
  return purges.size === 0 ? [] : (purges.get(purgedChatKey(chat)) ?? []);
}

/** Whether a file of the devices folder, by its path there, is one of this store's. */
export function isPurgedFile(file: string): boolean {
  return isSyncedFileName(path.posix.basename(file), "purged");
}

/**
 * Every purge the devices folder has, from every device's file. A file that
 * cannot be read, or an entry this build cannot, is left out, which leaves a
 * chat listed rather than hidden.
 */
export async function readPurges(devicesDir: string): Promise<Purges> {
  const fold = new SyncedFold();
  for (const device of await namesIn(devicesDir)) {
    for (const name of await namesIn(path.join(devicesDir, device))) {
      if (isPurgedFile(name)) {
        const file = path.join(devicesDir, device, name);
        // oxlint-disable-next-line studio/no-read-error-as-missing -- a purge not read leaves its chat listed, and nothing is written back
        const bytes = await fs.promises.readFile(file).catch(() => undefined);
        if (bytes) {
          fold.add(file, bytes);
        }
      }
    }
  }
  const purges = new Map<string, MadeOver[]>();
  for (const [key, value] of fold.entries()) {
    const entry = PurgeSchema.safeParse(value);
    const chat = key.split("/")[0];
    if (entry.success && chat !== undefined) {
      const { archived, read } = entry.data;
      const others = purges.get(chat) ?? [];
      purges.set(chat, [...others, { archivedAt: archived?.at, read }]);
    }
  }
  return purges;
}

async function namesIn(dir: string): Promise<string[]> {
  return (await fs.promises.readdir(dir).catch(() => [])).toSorted();
}
