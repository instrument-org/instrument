import fs from "node:fs";
import path from "node:path";
import { parallel } from "radashi";
import { z } from "zod";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { thisDevice } from "./chat/asks";
import { VERSIONS_FOLDERS } from "./chat/versions-folder";
import { filesNamedIn } from "./parse-files-block";
import { chatDir } from "./record-folders";
import { parseRecordFileName } from "./records/file-names";
import { getWorkspaceConfig } from "./workspace-config";
import { hostPathOf } from "./workspace-fs-layout";
import { workspaceHostPath } from "./workspace-relative-path";

/**
 * The files a chat made and handed to the person that are still on this
 * computer, which deleting the chat asks about:
 *
 * - one in a folder of the person's, which a turn of the chat recorded making
 *   where nothing was (`made`, `chat/turn-originals.ts`) and a reply handed
 *   over, and which the person never sent;
 * - one only in the chat's work folder, which a reply handed over. That
 *   folder goes with the chat, so keeping such a file moves it.
 *
 * Read off the chat's logs, its tasks' included, as text, with only the few
 * lines that name files parsed: a delete waits on the answer.
 */
export const MadeFileSchema = z.object({
  chat: ChatIdSchema,
  /** The folder it is in. */
  folder: AbsolutePathSchema,
  isFolder: z.boolean(),
  /** Whether it is only in the chat's work folder. */
  isInWorkFolder: z.boolean(),
  name: z.string(),
  path: AbsolutePathSchema,
  /** Its size in bytes; absent for a folder. */
  size: z.number().optional(),
  /** What the file was when looked at (`stampOf`), so one moved, replaced or changed since is told apart. */
  stamp: z.string(),
});

export type MadeFile = z.output<typeof MadeFileSchema>;

/** How many chats, and how many files, are read at once. */
const READ_LIMIT = 8;

/** Every file the chats made and handed over, those of each chat together. */
export async function madeFilesOf(
  chats: readonly ChatId[],
): Promise<MadeFile[]> {
  const files = await parallel({ limit: READ_LIMIT }, chats, async (chat) => {
    const { handed, made, sent } = await filesNamedBy(chatDir(chat));
    const inWorkFolder = await inWorkFolderOf(chat, handed);
    const inTheirs = await parallel(
      { limit: READ_LIMIT },
      [...made].filter((file) => handed.has(file) && !sent.has(file)),
      (file) => lookAt(chat, file),
    );
    const others = await parallel(
      { limit: READ_LIMIT },
      [...handed].filter((file) => path.isAbsolute(file)),
      (file) => lookAt(chat, file),
    );
    return [
      ...inTheirs.filter((file) => file?.isFolder === false),
      // Handed over from both places is one the person has already.
      ...inWorkFolder.filter(
        (file) =>
          !others.some(
            (other) =>
              other?.isInWorkFolder === false &&
              other.name === file.name &&
              other.size === file.size,
          ),
      ),
    ].filter((file) => file !== undefined);
  });
  return files.flat();
}

/** The files of a chat's work folder a reply handed over, by the records in `dir`. */
export async function handedInWorkFolder(
  chat: ChatId,
  dir: string,
): Promise<MadeFile[]> {
  return inWorkFolderOf(chat, (await filesNamedBy(dir)).handed);
}

async function inWorkFolderOf(
  chat: ChatId,
  handed: ReadonlySet<string>,
): Promise<MadeFile[]> {
  const work = workFolderOf(chat);
  const files = new Set(
    [...handed]
      .map((file) => path.resolve(work, file))
      .filter(
        (file) =>
          isInside(work, file) &&
          !VERSIONS_FOLDERS.some((name) =>
            isInside(path.join(work, name), file),
          ),
      ),
  );
  const looked = await parallel({ limit: READ_LIMIT }, [...files], (file) =>
    lookAt(chat, file),
  );
  return looked.filter((file) => file !== undefined);
}

async function lookAt(
  chat: ChatId,
  file: string,
): Promise<MadeFile | undefined> {
  const found = await fs.promises.lstat(file).catch(() => undefined);
  if (!found?.isFile() && !found?.isDirectory()) {
    return undefined;
  }
  return {
    chat,
    folder: AbsolutePathSchema.parse(path.dirname(file)),
    isFolder: found.isDirectory(),
    isInWorkFolder: isInside(workFolderOf(chat), file),
    name: path.basename(file),
    path: AbsolutePathSchema.parse(file),
    ...(found.isFile() && { size: found.size }),
    stamp: stampOf(found),
  };
}

/** What tells a file as it is from one moved, replaced or changed. */
export function stampOf({ ino, mtimeMs, size }: fs.Stats): string {
  return `${ino.toString()}:${size.toString()}:${mtimeMs.toString()}`;
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return (
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative)
  );
}

function workFolderOf(chat: ChatId): AbsolutePath {
  return AbsolutePathSchema.parse(
    path.join(getWorkspaceConfig().workFoldersDir, chat),
  );
}

/** What of a log's line is read here. */
const LineSchema = z.object({
  message: z.object({ id: z.string(), role: z.string() }).optional(),
  part: z
    .object({
      data: z
        .object({
          device: z.string().optional(),
          files: z
            .array(
              z.object({
                agentPath: z.string().optional(),
                filePath: z.string().optional(),
                hostPath: z.string().optional(),
              }),
            )
            .optional(),
          kind: z.string().optional(),
          made: z.array(z.string()).optional(),
        })
        .optional(),
      metadata: z.object({ messageId: z.string() }),
      text: z.string().optional(),
      type: z.string(),
    })
    .optional(),
});

/**
 * The files the logs in a chat's folder name: made by a turn on this
 * computer, handed over by a reply (a path in the work folder may be from
 * there), and sent by the person.
 */
async function filesNamedBy(dir: string) {
  const handed = new Set<string>();
  const made = new Set<string>();
  const sent = new Set<string>();
  const device = thisDevice();
  // A chat whose folder cannot be read is deleted with no question.
  const names = await fs.promises.readdir(dir).catch(() => []);
  for (const name of names) {
    if (parseRecordFileName(name)?.kind !== "log") {
      continue;
    }
    const log = await fs.promises
      .readFile(path.join(dir, name), "utf8")
      // oxlint-disable-next-line studio/no-read-error-as-missing -- its files are left out of the question
      .catch(() => "");
    const roles = new Map<string, string>();
    const texts: { message: string; text: string }[] = [];
    for (const line of log.split("\n")) {
      if (!NAMES_FILES.test(line)) {
        continue;
      }
      const read = parsed(line);
      if (read?.message) {
        roles.set(read.message.id, read.message.role);
      }
      const { data, metadata, text, type } = read?.part ?? {};
      if (type === "text" && text !== undefined && metadata) {
        texts.push({ message: metadata.messageId, text });
      } else if (type === "data-attachments") {
        for (const { agentPath, filePath } of data?.files ?? []) {
          if (filePath !== undefined) {
            sent.add(
              workspaceHostPath(filePath, getWorkspaceConfig().rootDir) ??
                hostPathOf(filePath),
            );
          }
          sent.add(hostPathOf(agentPath ?? ""));
        }
      } else if (type === "data-fileVersions" && data?.device === device) {
        for (const file of data.made ?? []) {
          made.add(file);
        }
        for (const { hostPath } of data.kind ? [] : (data.files ?? [])) {
          handed.add(hostPath ?? "");
        }
      }
    }
    for (const { message, text } of texts) {
      if (roles.get(message) === "assistant") {
        for (const file of filesNamedIn(text)) {
          handed.add(hostPathOf(file));
        }
      }
    }
  }
  return { handed, made, sent };
}

/** The lines worth parsing: a message, for whose it is, and a part that can name a file. */
const NAMES_FILES =
  /^\{"t":"message"|```files|"data-attachments"|"data-fileVersions"/;

function parsed(line: string): undefined | z.output<typeof LineSchema> {
  try {
    return LineSchema.safeParse(JSON.parse(line)).data;
  } catch {
    // Cut short by a crash.
    return undefined;
  }
}
