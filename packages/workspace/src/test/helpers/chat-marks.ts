import fs from "node:fs/promises";
import path from "node:path";

import { purgedKey } from "../../lib/purged-chats";
import { type DeviceId } from "../../lib/records/device-id";
import {
  logFileName,
  parseRecordFileName,
  settingsFileName,
} from "../../lib/records/file-names";
import { ChatFold } from "../../lib/records/fold";
import { recordLine } from "../../lib/records/record";
import { DEVICE_B, header } from "../../lib/records/test-records";
import {
  syncedFileName,
  syncedLine,
} from "../../lib/synced-store/synced-record";
import { type KeptDeletions } from "../../lib/record-folders";
import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";

/** Answers kept for the next launch, as `workspace.db` keeps them, in `rows` by session. */
export function keptInMemory() {
  const rows = new Map<
    StoreId.Session,
    { deletedAt: null | number; stamp: string }
  >();
  const kept: KeptDeletions = {
    keep: (judged) => {
      for (const { session, ...row } of judged) {
        rows.set(session, row);
      }
    },
    read: (session) => rows.get(session),
  };
  return { kept, rows };
}

/** The chat in a record folder, and what a computer that has all of it has read of its own session. */
export async function readWhole(dir: string) {
  const fold = new ChatFold();
  for (const name of await fs.readdir(dir)) {
    if (parseRecordFileName(name)) {
      fold.add(name, await fs.readFile(path.join(dir, name)), 0);
    }
  }
  const own = fold.chat().sessions.find(({ parent }) => parent === undefined);
  if (!own) {
    throw new Error(`No chat's own session in ${dir}`);
  }
  return { own, read: fold.seqsRead(own.id) };
}

/**
 * Marks the chat in a record folder deleted, or put back, as another computer
 * that had read all of it does, archiving it or not as older builds read it,
 * and answers the name of the log it is in: a new one of that computer's, as
 * one begins once it has read more.
 */
export async function markChat(
  dir: string,
  mark: "delete" | "putBack",
  { at = new Date(), device = DEVICE_B }: { at?: Date; device?: DeviceId } = {},
): Promise<string> {
  const { own, read } = await readWhole(dir);
  const logs = Object.keys(read).filter((stem) => stem.startsWith(device));
  const name = logFileName(own.id, device, logs.length + 1);
  await fs.appendFile(
    path.join(dir, settingsFileName(device)),
    recordLine({
      t: "set",
      seq: logs.length,
      at,
      device,
      field: "archived",
      session: own.id,
      value: mark === "delete",
    }),
  );
  await fs.writeFile(
    path.join(dir, name),
    recordLine(
      header(0, {
        at,
        chat: own.chat,
        continues: read,
        createdAt: own.createdAt,
        device,
        id: own.id,
      }),
    ) +
      recordLine(
        mark === "delete"
          ? { t: "delete", seq: 1, at, archived: { at, wrote: true }, read }
          : { t: "putBack", seq: 1, at },
      ),
  );
  return name;
}

/**
 * Says in a devices folder that another computer purged a chat, having read
 * its own session's logs as far as `read` names: the newest line of its key.
 */
export async function purgeChat(
  devicesDir: string,
  chat: ChatId,
  read: Record<string, number> = {},
  device = DEVICE_B,
): Promise<void> {
  const file = path.join(devicesDir, device, syncedFileName("purged"));
  await fs.mkdir(path.dirname(file), { recursive: true });
  const written = await fs.readFile(file, "utf8").catch(() => "");
  await fs.appendFile(
    file,
    syncedLine({
      t: "set",
      seq: written.split("\n").length - 1,
      at: new Date(),
      device,
      key: purgedKey(chat, device),
      value: { read },
    }),
  );
}
