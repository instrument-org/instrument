import fs from "node:fs";
import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import { type Purges, purgesOf } from "./purged-chats";
import { deletedAt, isPurged } from "./records/deletion";
import { parseRecordFileName } from "./records/file-names";
import { foldChat } from "./records/fold";
import { foldChatInFolder } from "./records/fold-folder";
import { keptByNameOnly } from "./workspace-files";

/**
 * Whether a chat is deleted, judged from its files (`records/deletion.ts`)
 * without holding its records or writing to them, for the chat index
 * (`record-folders.ts`), which says so to everything else.
 *
 * Only the chat's own session says it, so its logs and the chat's settings
 * files are all that is read, and they are folded only where one of the logs
 * has a `delete` or the chat has a purge. A file that cannot be read, or that
 * a sync service keeps by name only, leaves the chat listed.
 */

/** What is judged: a chat's own session, in its record folder. */
interface Judged {
  chat: ChatId;
  dir: string;
  purges: Purges;
  session: StoreId.Session;
}

type ReadFile = { bytes: Buffer; name: string };

/** How a `delete` line begins, as `recordLine` writes every record's `t` first. */
const DELETE_LINE = Buffer.from('{"t":"delete"');

/** When a chat was deleted (`deletedAt`), null for one that is not, or undefined where a file of it could not be read. */
export async function judgeChat(
  judged: Judged,
): Promise<null | number | undefined> {
  const { dir, session } = judged;
  const files: ReadFile[] = [];
  try {
    for (const name of judgedNames(await fs.promises.readdir(dir), session)) {
      const file = path.join(dir, name);
      if (keptByNameOnly(await fs.promises.stat(file))) {
        return undefined;
      }
      files.push({ bytes: await fs.promises.readFile(file), name });
    }
    // oxlint-disable-next-line studio/no-read-error-as-missing -- answered undefined, which keeps the chat listed
  } catch {
    return undefined;
  }
  return judgeRead(files, judged);
}

/* oxlint-disable studio/no-sync-content-read -- synchronous on purpose: discover runs under resolveChat, which is synchronous, and passes over a file kept by name only. */
/** `judgeChat` in this tick, for a chat found where the index had none. */
export function judgeChatNow(judged: Judged): null | number | undefined {
  const { dir, session } = judged;
  const files: ReadFile[] = [];
  try {
    for (const name of judgedNames(fs.readdirSync(dir), session)) {
      const file = path.join(dir, name);
      if (keptByNameOnly(fs.statSync(file))) {
        return undefined;
      }
      files.push({ bytes: fs.readFileSync(file), name });
    }
    // oxlint-disable-next-line studio/no-read-error-as-missing -- answered undefined, which keeps the chat listed
  } catch {
    return undefined;
  }
  return judgeRead(files, judged);
}
/* oxlint-enable studio/no-sync-content-read */

function judgeRead(
  files: readonly ReadFile[],
  { chat, purges, session }: Judged,
): null | number {
  const ofChat = purgesOf(purges, chat);
  if (
    ofChat.length === 0 &&
    !files.some(({ bytes }) => bytes.includes(DELETE_LINE))
  ) {
    return null;
  }
  const own = foldChat(files).sessions.find(({ id }) => id === session);
  return own === undefined ? null : deletedAt(own, ofChat);
}

/**
 * What an answer of `judgeChat` was read from, as one string a kept answer is
 * told by: each file with its size, since a file only grows, and the chat's
 * purges. Undefined where a file could not be looked at.
 */
export async function judgedStamp({
  chat,
  dir,
  purges,
  session,
}: Judged): Promise<string | undefined> {
  try {
    const sizes: string[] = [];
    for (const name of judgedNames(await fs.promises.readdir(dir), session)) {
      const { size } = await fs.promises.stat(path.join(dir, name));
      sizes.push(`${name}:${size}`);
    }
    return JSON.stringify([sizes, purgesOf(purges, chat)]);
  } catch {
    return undefined;
  }
}

function judgedNames(
  names: readonly string[],
  session: StoreId.Session,
): string[] {
  return names
    .filter((name) => {
      const parsed = parseRecordFileName(name);
      return (
        parsed?.kind === "settings" ||
        (parsed?.kind === "log" && parsed.session === session)
      );
    })
    .toSorted();
}

/**
 * Whether any of a purged chat's copies on this computer, each in one of
 * `dirs`, holds something no purge had read, so the chat stays: a message of
 * the person's, a put back, or a delete of its own that still has its days
 * to run. Undefined while none has the chat's own session, or a file of one
 * cannot be read.
 */
export async function copiesStay(
  chat: ChatId,
  dirs: readonly string[],
  purges: Purges,
): Promise<boolean | undefined> {
  try {
    const copies = await Promise.all(
      dirs.map(async (dir) =>
        fs.existsSync(dir)
          ? (await foldChatInFolder(dir)).sessions.find(
              ({ parent }) => parent === undefined,
            )
          : undefined,
      ),
    );
    const found = copies.filter((own) => own !== undefined);
    return found.length === 0
      ? undefined
      : found.some((own) => !isPurged(own, purgesOf(purges, chat)));
  } catch {
    return undefined;
  }
}
