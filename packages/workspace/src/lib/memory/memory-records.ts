import path from "node:path";
import { z } from "zod";

import { ChatIdSchema } from "../../schemas/chat-id";
import { heldStore } from "../synced-store/held-stores";
import {
  type ChangeMaker,
  type SyncedOp,
  withUnknownFieldsOf,
} from "../synced-store/synced-record";
import { utcStamp } from "../utc-stamp";
import { workspacePlaces } from "../workspace-places";

/**
 * What the app keeps about each memory apart from its words: the chat it was
 * learned in and when it was saved, in a synced store
 * (`docs/architecture/synced-stores.md`), each device appending to its own
 * `.instrument/devices/<device>/memory.jsonl`, a key per memory by its file's
 * name in `Memory/` (`pacific-time.md`), newest winning per key. The file is
 * the memory's text alone, so the person reads and edits nothing but it.
 *
 * A memory file renamed by hand is a memory the store has nothing about: it
 * shows with no chat and dated by the file. Matching it to the record it
 * left would also match a memory written by hand to one deleted by hand.
 */

const MemoryRecordSchema = z.object({
  /** The chat it was learned in, when a chat saved it. */
  chat: ChatIdSchema.optional(),
  /** When it was saved or last corrected. */
  updated: z.iso.datetime({ offset: true }),
});

export type MemoryRecord = z.output<typeof MemoryRecordSchema>;

/** The memory store of the workspace a memory folder is at the top of. */
function memoryStore(dir: string) {
  return heldStore("memory", {
    device: workspacePlaces().deviceId,
    rootDir: path.dirname(dir),
  });
}

/** Every memory's record, by its file's name, for the memory folder `dir`. */
export async function readMemoryRecords(
  dir: string,
): Promise<Map<string, MemoryRecord>> {
  const store = await memoryStore(dir);
  const records = new Map<string, MemoryRecord>();
  for (const [fileName, value] of store.entries()) {
    const parsed = MemoryRecordSchema.safeParse(value);
    if (parsed.success) {
      records.set(fileName, parsed.data);
    }
  }
  return records;
}

/**
 * One change to a memory's record: set whole, or gone with its file, `record`
 * then being what the memory had until then.
 */
export interface MemoryRecordOp {
  /** What made the change where it was not the person. */
  by?: ChangeMaker;
  fileName: string;
  gone?: true;
  record: MemoryRecord;
}

/**
 * Writes the changes as the running workspace's device, each record with
 * any field a newer build added to the stored one kept. One that would
 * change nothing writes nothing.
 */
export async function writeMemoryRecords(
  dir: string,
  ops: readonly MemoryRecordOp[],
): Promise<void> {
  const store = await memoryStore(dir);
  await store.exclusive(() =>
    store.apply(
      ops.flatMap(({ by, fileName, gone, record }): SyncedOp[] => {
        const stored = store.get(fileName);
        const set: SyncedOp = {
          key: fileName,
          t: "set",
          value: withUnknownFieldsOf(
            stored,
            MemoryRecordSchema.parse(record),
            MemoryRecordSchema.shape,
          ),
        };
        if (!gone) {
          return [{ ...set, by }];
        }
        return [
          // A file written by hand has no record, and the store keeps no
          // delete of a key it does not have.
          ...(stored === undefined ? [set] : []),
          { by, key: fileName, t: "del" },
        ];
      }),
    ),
  );
}

/**
 * When the person deleted each memory they have not brought back since, by
 * its file's name. The store has a deleted memory's name and never its
 * words, and has it for good.
 */
export async function readDeletedByPerson(
  dir: string,
): Promise<Map<string, Date>> {
  const store = await memoryStore(dir);
  return store.deletedByPerson();
}

/**
 * The key of the clean-up mark: not a memory file's name, which ends in
 * `.md`, so no memory's record is ever it, and every reader of the records
 * skips its value, which is no memory record.
 */
const CLEAN_UP_KEY = "clean-up";

const CleanUpMarkSchema = z.object({
  /** When memories start counting toward the offer to clean them up. */
  since: z.iso.datetime({ offset: true }),
});

/**
 * When memories start counting toward the Memory page's offer to clean them
 * up, in ms since the epoch, or 0 when it was never dismissed or taken. In
 * the synced store, so a clean-up or a dismissal on one computer holds on
 * every computer that shares the workspace.
 */
export async function readMemoryCleanUpSince(dir: string): Promise<number> {
  const store = await memoryStore(dir);
  const parsed = CleanUpMarkSchema.safeParse(store.get(CLEAN_UP_KEY));
  return parsed.success ? Date.parse(parsed.data.since) : 0;
}

/** Sets when memories start counting toward the offer to clean them up. */
export async function writeMemoryCleanUpSince(
  dir: string,
  since: number,
): Promise<void> {
  const store = await memoryStore(dir);
  await store.exclusive(() =>
    store.apply([
      {
        key: CLEAN_UP_KEY,
        t: "set",
        value: withUnknownFieldsOf(
          store.get(CLEAN_UP_KEY),
          CleanUpMarkSchema.parse({ since: utcStamp(new Date(since)) }),
          CleanUpMarkSchema.shape,
        ),
      },
    ]),
  );
}
