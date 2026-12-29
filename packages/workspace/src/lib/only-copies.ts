import fs from "node:fs";
import path from "node:path";
import { parallel } from "radashi";
import { z } from "zod";

import { type ChatId } from "../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { VERSIONS_FOLDERS } from "./chat/versions-folder";
import { filesNamedIn } from "./parse-files-block";
import { chatDir } from "./record-folders";
import { parseRecordFileName } from "./records/file-names";
import { hostPathOf } from "./workspace-fs-layout";
import { workspacePlaces } from "./workspace-places";

/** How many chats, and how many files of one, are read at once. */
const READ_LIMIT = 8;

/**
 * The work folders, among the chats', with a file a reply handed the person
 * that no reply handed over from anywhere else as well. A work folder is
 * deleted with its chat, so deleting such a chat asks first. It decides only
 * whether to ask, never what is deleted, so a chat that cannot be read has
 * none.
 *
 * Read off the logs, the chat's own and its tasks', as text, with only the
 * lines that hand files over parsed: a delete waits on the answer.
 */
export async function workFoldersWithOnlyCopies(
  chats: readonly ChatId[],
): Promise<AbsolutePath[]> {
  const folders = await parallel({ limit: READ_LIMIT }, chats, async (chat) => {
    const work = AbsolutePathSchema.parse(
      path.join(workspacePlaces().workFoldersDir, chat),
    );
    // Most have nothing in them, and then no log is read.
    const names = await fs.promises
      .readdir(work)
      // oxlint-disable-next-line studio/no-read-error-as-missing -- it is then deleted without being asked about
      .catch(() => []);
    return names.length > 0 && (await hasOnlyCopy(chatDir(chat), work))
      ? work
      : undefined;
  });
  return folders.filter((folder) => folder !== undefined);
}

async function hasOnlyCopy(records: string, work: string): Promise<boolean> {
  const handed = [...(await handedOverIn(records))];
  const looked = await parallel({ limit: READ_LIMIT }, handed, lookAt);
  const there = looked.filter((file) => file !== undefined);
  const isWorking = (file: string) => isInside(work, file);
  return there.some(
    ({ file, name, size }) =>
      isWorking(file) &&
      !VERSIONS_FOLDERS.some((versions) =>
        isInside(path.join(work, versions), file),
      ) &&
      !there.some(
        (other) =>
          !isWorking(other.file) && other.name === name && other.size === size,
      ),
  );

  /** A file or folder as it is now, a path a reply wrote from the work folder. */
  async function lookAt(named: string) {
    const file = path.resolve(work, named);
    const found = await fs.promises.lstat(file).catch(() => undefined);
    return found?.isFile() || found?.isDirectory()
      ? {
          file,
          name: path.basename(file),
          size: found.isFile() ? found.size : undefined,
        }
      : undefined;
  }
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

/** What a reply hands files over by. */
const FILES_FENCE = "```files";
const LineSchema = z.object({ part: z.object({ text: z.string() }) });

/** The paths the replies in a chat's logs handed over. */
async function handedOverIn(records: string): Promise<Set<string>> {
  const handed = new Set<string>();
  const names = await fs.promises
    .readdir(records)
    // oxlint-disable-next-line studio/no-read-error-as-missing -- it is then deleted without being asked about
    .catch(() => []);
  for (const name of names) {
    if (parseRecordFileName(name)?.kind !== "log") {
      continue;
    }
    const log = await fs.promises
      .readFile(path.join(records, name))
      // oxlint-disable-next-line studio/no-read-error-as-missing -- it is then deleted without being asked about
      .catch(() => Buffer.of());
    for (const line of linesWith(log, FILES_FENCE)) {
      const read = LineSchema.safeParse(parsed(line));
      for (const file of read.success
        ? filesNamedIn(read.data.part.text)
        : []) {
        handed.add(hostPathOf(file));
      }
    }
  }
  return handed;
}

/** The lines of a log with `text` in them, found in its bytes, since few of its lines have it. */
function* linesWith(log: Buffer, text: string): Generator<string> {
  let at = log.indexOf(text);
  while (at !== -1) {
    const start = log.lastIndexOf("\n", at) + 1;
    const next = log.indexOf("\n", at);
    const end = next === -1 ? log.length : next;
    yield log.toString("utf8", start, end);
    at = log.indexOf(text, end);
  }
}

function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    // Cut short by a crash.
    return undefined;
  }
}
