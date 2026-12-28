import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { type AbsolutePath } from "../../schemas/paths";
import { AbsolutePathSchema } from "../../schemas/paths";
import { MEMORY_FOLDER_NAME } from "../../constants";
import { ChatIdSchema } from "../../schemas/chat-id";
import { ownFolder } from "../own-file";
import { rewriteFileSync } from "../rewrite-file";
import {
  FileNotAtHand,
  isWorkspaceThere,
  nameBehindPlaceholder,
  readTextPromptly,
} from "../workspace-files";
import { utcStamp } from "../utc-stamp";
import { chatIdNamedBy, splitFrontMatter } from "@instrument-org/shared";

import { isRecord } from "../is-record";
import { workspacePlaces } from "../workspace-places";
import { type WorkspaceTrash } from "../workspace-trash";
import {
  type MemoryRecord,
  readMemoryRecords,
  writeMemoryRecords,
} from "./memory-records";

/**
 * What the conversation's agent keeps about the user across every chat: a
 * folder of Markdown files, one memory each, `Memory/` at the workspace's
 * top level, beside the chats and the drafts.
 *
 * Files rather than rows so the user can open the folder and read, edit, or
 * delete a memory with nothing but a file manager, and so a memory the agent
 * wrote and one the user typed into a new file are the same thing. Each file
 * is the memory's text alone; the chat it was learned in and when it last
 * changed are its record in the memory store (`memory-records.ts`).
 *
 * One file per memory rather than one list, because a memory is corrected by
 * being replaced under its name and forgotten by being deleted, and both are
 * one file operation the user can also do by hand.
 */

const FILE_EXTENSION = ".md";

/** How long a memory's name may be. A name is a slug saying what it is about. */
const MEMORY_NAME_MAX = 48;
/** How much one memory may hold. A memory is a fact, not a document. */
export const MEMORY_TEXT_MAX = 2000;

/**
 * How long a memory's file may take to read. `Memory/` is the person's,
 * where a cloud service may keep a file by name only, and a turn reads
 * every memory before it runs.
 */
const MEMORY_READ_MS = 3000;

/**
 * A memory whose file is not on this computer to read at once: kept in the
 * cloud only, and asked for, or slow to read.
 */
export class MemoryNotAtHand extends Error {
  constructor(name: string) {
    super(
      `memory "${name}" isn't downloaded to this computer yet. Try again shortly.`,
    );
  }
}

/** A name for a new memory. A file the person named themselves can have any other. */
export const MemoryNameSchema = z
  .string()
  .min(1)
  .max(MEMORY_NAME_MAX)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "A memory's name is lowercase words joined by hyphens, like pacific-time",
  );

export const MemorySchema = z.object({
  /** When it was saved or last corrected, in ms since the epoch. */
  at: z.number(),
  /** The chat it was learned in, when a chat saved it. */
  chat: ChatIdSchema.optional(),
  /** The file's name without its extension. */
  name: z.string(),
  /** Where the file is on disk, for a viewer that opens it. */
  path: z.string(),
  /** The memory, whole. */
  text: z.string(),
});

export type Memory = z.output<typeof MemorySchema>;

/**
 * A memory moved to the Trash, with what puts its file back from there
 * (`putBackMemories`), or null when it can't come back.
 */
export type ForgottenMemory = Memory & { putBack: null | string };

/**
 * Moves the named memories' files to the Trash and hands back what they
 * held. Names with no file are simply absent from the answer. Moves every
 * one it can, telling `onForgotten` of each, then throws the first failure.
 *
 * Several at once rather than one at a time, because forgetting a dozen is
 * one decision a person made once: a call each would publish a change each,
 * and the list on screen would redraw its way down to the answer.
 */
export async function forgetMemories(
  dir: AbsolutePath,
  names: readonly string[],
  {
    onForgotten,
    trash,
  }: { onForgotten?: (name: string) => void; trash: WorkspaceTrash },
): Promise<ForgottenMemory[]> {
  const found = await Promise.all(names.map((name) => readMemory(dir, name)));
  const memories = found.flatMap((memory) => (memory ? [memory] : []));
  if (memories.length === 0) {
    return [];
  }
  const { trashItem, trashItemUndoably } = trash;
  const outcomes = await Promise.allSettled(
    memories.map(async (memory) => {
      const at = AbsolutePathSchema.parse(memory.path);
      const putBack = trashItemUndoably
        ? await trashItemUndoably(at)
        : await trashItem(at).then(() => null);
      return { ...memory, putBack };
    }),
  );
  const forgotten = outcomes.flatMap((outcome) =>
    outcome.status === "fulfilled" ? [outcome.value] : [],
  );
  await writeMemoryRecords(
    dir,
    forgotten.map((memory) => ({
      fileName: `${memory.name}${FILE_EXTENSION}`,
      gone: true as const,
    })),
  );
  publisher.publish("memory.changed", null);
  for (const { name } of forgotten) {
    onForgotten?.(name);
  }
  const failed = outcomes.find((outcome) => outcome.status === "rejected");
  if (failed) {
    throw failed.reason;
  }
  return forgotten;
}

/**
 * Puts memories `forgetMemories` moved to the Trash back from there, each
 * with the chat it was learned in and when, as it was. Puts back every one
 * it can, telling `onPutBack` of each, then throws the first failure.
 */
export async function putBackMemories(
  dir: AbsolutePath,
  memories: readonly {
    at: number;
    chat?: Memory["chat"];
    name: string;
    putBack: string;
  }[],
  {
    onPutBack,
    trash,
  }: {
    onPutBack?: (name: string) => void;
    trash: Pick<WorkspaceTrash, "putBackFromTrash">;
  },
): Promise<void> {
  const { putBackFromTrash } = trash;
  if (!putBackFromTrash) {
    throw new Error("Those memories can’t be restored.");
  }
  const outcomes = await Promise.allSettled(
    memories.map(async (memory) => {
      await putBackFromTrash(memory.putBack);
      return memory;
    }),
  );
  const back = outcomes.flatMap((outcome) =>
    outcome.status === "fulfilled" ? [outcome.value] : [],
  );
  await writeMemoryRecords(
    dir,
    back.map(({ at, chat, name }) => ({
      fileName: `${name}${FILE_EXTENSION}`,
      record: { ...(chat ? { chat } : {}), updated: utcStamp(new Date(at)) },
    })),
  );
  publisher.publish("memory.changed", null);
  for (const { name } of back) {
    onPutBack?.(name);
  }
  const failed = outcomes.find((outcome) => outcome.status === "rejected");
  if (failed) {
    throw failed.reason;
  }
}

/** Moves one memory's file to the Trash. Returns what it held, or nothing when there was none. */
export async function forgetMemory(
  dir: AbsolutePath,
  name: string,
  { trash }: { trash: WorkspaceTrash },
): Promise<Memory | undefined> {
  const [memory] = await forgetMemories(dir, [name], { trash });
  return memory;
}

/**
 * Every memory, newest first, the order both the note and the list show them
 * in. Files that are not Markdown, and hidden ones, are not memories. Throws
 * as {@link listMemoriesAtHand} does.
 */
export async function listMemories(dir: AbsolutePath): Promise<Memory[]> {
  return (await listMemoriesAtHand(dir)).memories;
}

/**
 * Every memory whose file reads at once, newest first, and the names of the
 * rest. `notAtHand`: files a cloud service keeps by name only, whose download
 * is asked for and which no read waits on, and files not read within
 * `withinMs`. `unreadable`: files whose read failed. Throws where the folder
 * can't be listed, or while the workspace is away, which is not an empty
 * memory: a sync service signed out takes the files and can leave the folders.
 */
export async function listMemoriesAtHand(
  dir: AbsolutePath,
  { withinMs = MEMORY_READ_MS }: { withinMs?: number } = {},
): Promise<{
  memories: Memory[];
  notAtHand: string[];
  unreadable: string[];
}> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (await isGone(dir, error)) {
      return { memories: [], notAtHand: [], unreadable: [] };
    }
    throw error;
  }
  if (!(await isWorkspaceThere(path.dirname(dir)))) {
    throw new Error("The workspace is away, so its memories can't be listed");
  }
  const fileNames = new Set(
    entries.flatMap((entry) => {
      if (!entry.isFile()) {
        return [];
      }
      // Before macOS 14, iCloud Drive keeps an evicted file as a hidden placeholder.
      const name = nameBehindPlaceholder(entry.name) ?? entry.name;
      return isMemoryFileName(name) ? [name] : [];
    }),
  );
  const records = await readMemoryRecords(dir);
  const notAtHand: string[] = [];
  const unreadable: string[] = [];
  const memories = await Promise.all(
    [...fileNames].map((fileName) =>
      readMemoryFile(dir, fileName, records, withinMs).catch(
        (error: unknown) => {
          (error instanceof FileNotAtHand ? notAtHand : unreadable).push(
            fileName.slice(0, -FILE_EXTENSION.length),
          );
          return undefined;
        },
      ),
    ),
  );
  return {
    memories: memories
      .flatMap((memory) => (memory ? [memory] : []))
      .sort((a, b) => b.at - a.at || a.name.localeCompare(b.name)),
    notAtHand: notAtHand.toSorted(),
    unreadable: unreadable.toSorted(),
  };
}

/**
 * What memory holds, as a fingerprint per name: what a session is recorded
 * as having been told, and what the memories of a later moment are compared
 * against to find which were saved, corrected, or forgotten since. The empty
 * set's digests are the empty record, which is also what a session that has
 * been told nothing is taken to know.
 */
export function memoryDigests(memories: Memory[]): Record<string, string> {
  return Object.fromEntries(
    memories.map((memory) => [
      memory.name,
      createHash("sha1").update(`${memory.at}\n${memory.text}`).digest("hex"),
    ]),
  );
}

/** Where memory lives in this workspace, `Memory/` at its top level. */
export function memoryDir(): AbsolutePath {
  return AbsolutePathSchema.parse(
    path.join(workspacePlaces().rootDir, MEMORY_FOLDER_NAME),
  );
}

/** The first line of a memory, which is the fact when the rest is detail. */
export function memoryHeadline(text: string): string {
  return text.split("\n")[0]?.trim() ?? "";
}

/**
 * One memory by name, or nothing when there is no such file. A person names
 * the files they write as they like, so any name a file in the folder can
 * have is read, and one that would lead out of it is no memory. Throws
 * {@link MemoryNotAtHand} for a file not on this computer to read at once,
 * and the failure itself for one that can't be read.
 */
export async function readMemory(
  dir: AbsolutePath,
  name: string,
): Promise<Memory | undefined> {
  const fileName = fileNamed(name);
  if (!fileName) {
    return undefined;
  }
  try {
    return await readMemoryFile(
      dir,
      fileName,
      await readMemoryRecords(dir),
      MEMORY_READ_MS,
    );
  } catch (error) {
    throw error instanceof FileNotAtHand ? new MemoryNotAtHand(name) : error;
  }
}

/**
 * Keeps a memory under a name, replacing the one the name held: a fact that
 * supersedes another is saved to the same name, which is how memory stays one
 * corrected set rather than a pile. The file gets the text alone, and the
 * memory store the chat and the moment.
 */
export async function saveMemory(
  dir: AbsolutePath,
  { chat, name, text }: { chat?: Memory["chat"]; name: string; text: string },
): Promise<{ memory: Memory; replaced: boolean }> {
  const fileName = fileNamed(name);
  if (!fileName) {
    throw new Error(`"${name}" is not a name a memory can have.`);
  }
  const body = text.trim();
  if (!body) {
    throw new Error("A memory needs some text.");
  }
  if (body.length > MEMORY_TEXT_MAX) {
    throw new Error(
      `A memory holds at most ${MEMORY_TEXT_MAX} characters; this one is ${body.length}. Keep the fact and leave the rest to the chat.`,
    );
  }
  // To the second, as the store says it, so the memory handed back is the
  // one a read gives.
  const at = Math.floor(Date.now() / 1000) * 1000;
  const filePath = path.join(dir, fileName);
  // Built from the file as it is when written: front matter in it that this
  // build does not know, left by the person or another program, stays.
  let replaced = false;
  await refuseLinked(dir, filePath, { make: true });
  // A cloud service may keep the file by name only: the write below reads
  // it on the main thread, so a file not read here at once is not written.
  await readTextPromptly(filePath, MEMORY_READ_MS).catch((error: unknown) => {
    if (error instanceof FileNotAtHand) {
      throw new MemoryNotAtHand(name);
    }
  });
  rewriteFileSync(filePath, (held) => {
    replaced = held !== undefined;
    return memoryFile({ body, others: othersIn(held) });
  });
  await writeMemoryRecords(dir, [
    {
      fileName,
      record: { ...(chat ? { chat } : {}), updated: utcStamp(new Date(at)) },
    },
  ]);
  publisher.publish("memory.changed", null);
  return {
    memory: {
      at,
      ...(chat ? { chat } : {}),
      name,
      path: filePath,
      text: body,
    },
    replaced,
  };
}

/**
 * Refuses a memory file where the memory folder or the file is a link. The
 * app reads and writes memories outside every sandbox, in a folder a chat
 * may write, so a link there could lead it to a file the chat may not reach.
 */
async function refuseLinked(
  dir: AbsolutePath,
  filePath: string,
  { make = false }: { make?: boolean } = {},
): Promise<void> {
  ownFolder({ dir, folder: dir, make });
  if ((await fs.lstat(filePath).catch(() => undefined))?.isSymbolicLink()) {
    throw Object.assign(new Error(`ELOOP: ${filePath} is a symbolic link`), {
      code: "ELOOP",
    });
  }
}

/**
 * The file a memory by this name is in, or nothing for a name no file in the
 * memory folder can have. The name is joined onto the folder, so one with a
 * path in it, which could lead out of it, has none.
 */
function fileNamed(name: string): string | undefined {
  const fileName = `${name}${FILE_EXTENSION}`;
  return isMemoryFileName(fileName) && path.basename(fileName) === fileName
    ? fileName
    : undefined;
}

/**
 * Whether a failure to read the memory folder `dir`, or a file in it, says
 * that nothing is there, and not that the whole workspace is away.
 */
async function isGone(dir: AbsolutePath, error: unknown): Promise<boolean> {
  return isCode(error, "ENOENT") && (await isWorkspaceThere(path.dirname(dir)));
}

function isCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

/** Whether a name in the memory folder is a memory's: Markdown, and not hidden. */
function isMemoryFileName(name: string): boolean {
  return name.endsWith(FILE_EXTENSION) && !name.startsWith(".");
}

/**
 * One memory: the file's text, with the chat and the moment its record
 * names. A file with no record (one the person wrote, or renamed) is dated
 * by the file, unless front matter an earlier build wrote says otherwise.
 * Nothing where there is no such file, or a link at its name
 * (`refuseLinked`). Throws {@link FileNotAtHand} for a file not read within
 * `withinMs`, or kept in the cloud only, and any other failure as it is.
 */
async function readMemoryFile(
  dir: AbsolutePath,
  fileName: string,
  records: ReadonlyMap<string, MemoryRecord>,
  withinMs: number,
): Promise<Memory | undefined> {
  const filePath = path.join(dir, fileName);
  let raw: string;
  let modifiedAt: number;
  try {
    await refuseLinked(dir, filePath);
    raw = await readTextPromptly(filePath, withinMs);
    modifiedAt = (await fs.stat(filePath)).mtimeMs;
  } catch (error) {
    if (isCode(error, "ELOOP") || (await isGone(dir, error))) {
      return undefined;
    }
    throw error;
  }
  const name = fileName.slice(0, -FILE_EXTENSION.length);
  // A file the user wrote by hand has no front matter, and it is a memory
  // all the same.
  const { front, text } = splitMemoryFile(raw);
  if (!text) {
    return undefined;
  }
  const record = records.get(fileName) ?? recordInFront(front);
  const at = record ? Date.parse(record.updated) : modifiedAt;
  return {
    at,
    ...(record?.chat ? { chat: record.chat } : {}),
    name,
    path: filePath,
    text,
  };
}

/**
 * A memory file's front matter, where it has some that is YAML, and its
 * text. A file with none is all text.
 */
function splitMemoryFile(raw: string): {
  front: Record<string, unknown> | undefined;
  text: string;
} {
  const split = splitFrontMatter(raw);
  if (!split.ok) {
    return { front: undefined, text: raw.trim() };
  }
  let data: unknown;
  try {
    data = parseYaml(split.block) as unknown;
  } catch {
    data = {};
  }
  return {
    front: isRecord(data) ? data : undefined,
    text: split.body.replaceAll("\r\n", "\n").trim(),
  };
}

/**
 * The record front matter an earlier build wrote makes: its `chat` link and
 * its `updated` moment. Nothing where it names no moment.
 */
function recordInFront(
  front: Record<string, unknown> | undefined,
): MemoryRecord | undefined {
  const updated = front?.updated;
  const at =
    updated instanceof Date
      ? updated.getTime()
      : typeof updated === "string"
        ? Date.parse(updated)
        : Number.NaN;
  if (Number.isNaN(at)) {
    return undefined;
  }
  const chat = ChatIdSchema.safeParse(
    typeof front?.chat === "string" ? chatIdNamedBy(front.chat) : undefined,
  );
  return {
    ...(chat.success ? { chat: chat.data } : {}),
    updated: utcStamp(new Date(at)),
  };
}

/**
 * The file: the memory, under any front matter of anyone else's, as it was
 * found.
 */
function memoryFile({
  body,
  others,
}: {
  body: string;
  others: Record<string, unknown>;
}): string {
  if (Object.keys(others).length === 0) {
    return `${body}\n`;
  }
  return `---\n${stringifyYaml(others, { sortMapEntries: true }).trimEnd()}\n---\n${body}\n`;
}

/** The keys earlier builds wrote, and so the ones that are nobody else's. */
const OWN_KEYS = new Set(["chat", "updated"]);

/**
 * The keys the first 2.0 betas wrote: the chat's title (`from`), its
 * session (`thread`) and when (`at`). Theirs only where `at` comes with one
 * of the others and no `updated`, so a person's own `at` stays.
 */
const BETA_KEYS = new Set(["at", "from", "thread"]);

function isBetaFront(front: Record<string, unknown> | undefined): boolean {
  return (
    front !== undefined &&
    front.updated === undefined &&
    front.at !== undefined &&
    (front.from !== undefined || front.thread !== undefined)
  );
}

function isOwnKey(front: Record<string, unknown> | undefined, key: string) {
  return OWN_KEYS.has(key) || (isBetaFront(front) && BETA_KEYS.has(key));
}

/**
 * Front matter in what the file held that this build does not know, so a
 * correction keeps it. A file with none, or one nobody can parse, has
 * nothing to keep.
 */
function othersIn(held: string | undefined): Record<string, unknown> {
  const front = held === undefined ? undefined : splitMemoryFile(held).front;
  return Object.fromEntries(
    Object.entries(front ?? {}).filter(([key]) => !isOwnKey(front, key)),
  );
}
