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
import { type DeviceId } from "../../schemas/device-id";
import { ownFolder } from "../own-file";
import { rewriteFileSync } from "../rewrite-file";
import {
  FileNotAtHand,
  nameBehindPlaceholder,
  readTextPromptly,
  readWithin,
} from "../workspace-files";
import { utcStamp } from "../utc-stamp";
import { chatIdNamedBy, splitFrontMatter } from "@instrument-org/shared";

import { isRecord } from "../is-record";
import { getWorkspaceConfig } from "../workspace-config";
import { workspaceLayout } from "../workspace-layout";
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
const MEMORY_TEXT_MAX = 2000;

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
  { onForgotten }: { onForgotten?: (name: string) => void } = {},
): Promise<ForgottenMemory[]> {
  const found = await Promise.all(names.map((name) => readMemory(dir, name)));
  const memories = found.flatMap((memory) => (memory ? [memory] : []));
  if (memories.length === 0) {
    return [];
  }
  const { trashItem, trashItemUndoably } = getWorkspaceConfig();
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
  { onPutBack }: { onPutBack?: (name: string) => void } = {},
): Promise<void> {
  const { putBackFromTrash } = getWorkspaceConfig();
  if (!putBackFromTrash) {
    throw new Error("Those memories can't be put back.");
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
): Promise<Memory | undefined> {
  const [memory] = await forgetMemories(dir, [name]);
  return memory;
}

/**
 * Every memory, newest first, the order both the note and the list show them
 * in. Files that are not Markdown, and hidden ones, are not memories.
 */
export async function listMemories(dir: AbsolutePath): Promise<Memory[]> {
  return (await listMemoriesAtHand(dir)).memories;
}

/**
 * Every memory whose file reads at once, newest first, and the names of the
 * rest: files a cloud service keeps by name only, whose download is asked
 * for and which no read waits on, and files not read within `withinMs`.
 */
export async function listMemoriesAtHand(
  dir: AbsolutePath,
  { withinMs = MEMORY_READ_MS }: { withinMs?: number } = {},
): Promise<{ memories: Memory[]; notAtHand: string[] }> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return { memories: [], notAtHand: [] };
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
  const memories = await Promise.all(
    [...fileNames].map((fileName) =>
      readMemoryFile(dir, fileName, records, withinMs).catch(
        (error: unknown) => {
          if (!(error instanceof FileNotAtHand)) {
            throw error;
          }
          notAtHand.push(fileName.slice(0, -FILE_EXTENSION.length));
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
    path.join(getWorkspaceConfig().rootDir, MEMORY_FOLDER_NAME),
  );
}

/** The first line of a memory, which is the fact when the rest is detail. */
export function memoryHeadline(text: string): string {
  return text.split("\n")[0]?.trim() ?? "";
}

/**
 * One memory by name, or nothing when there is no such file. A name the
 * schema refuses is no memory either, before it reaches the path: the name
 * is joined onto the folder, and only a slug stays inside it. Throws
 * {@link MemoryNotAtHand} for a file not on this computer to read at once.
 */
export async function readMemory(
  dir: AbsolutePath,
  name: string,
): Promise<Memory | undefined> {
  if (!MemoryNameSchema.safeParse(name).success) {
    return undefined;
  }
  try {
    return await readMemoryFile(
      dir,
      `${name}${FILE_EXTENSION}`,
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
  const parsedName = MemoryNameSchema.parse(name);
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
  const fileName = `${parsedName}${FILE_EXTENSION}`;
  const filePath = path.join(dir, fileName);
  // Built from the file as it is when written: front matter in it that this
  // build does not know, left by the person or another program, stays.
  let replaced = false;
  await refuseLinked(dir, filePath, { make: true });
  // A cloud service may keep the file by name only: the write below reads
  // it on the main thread, so a file not read here at once is not written.
  await readTextPromptly(filePath, MEMORY_READ_MS).catch((error: unknown) => {
    if (error instanceof FileNotAtHand) {
      throw new MemoryNotAtHand(parsedName);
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
      name: parsedName,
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

/** Whether a name in the memory folder is a memory's: Markdown, and not hidden. */
function isMemoryFileName(name: string): boolean {
  return name.endsWith(FILE_EXTENSION) && !name.startsWith(".");
}

/**
 * One memory: the file's text, with the chat and the moment its record
 * names. A file with no record (one the person wrote, or renamed) is dated
 * by the file, unless front matter an earlier build wrote says otherwise,
 * which the launch takes into the store (`moveMemoryFrontMatterToStore`).
 * Throws {@link FileNotAtHand} for a file not read within `withinMs`, or
 * kept in the cloud only.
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
    if (error instanceof FileNotAtHand) {
      throw error;
    }
    return undefined;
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

/** What the first betas' front matter says, its session turned into the chat it was in where that chat is still here. */
async function recordInBetaFront(
  front: Record<string, unknown> | undefined,
  chatOfSession: (session: string) => Promise<string | undefined>,
): Promise<MemoryRecord | undefined> {
  if (!isBetaFront(front)) {
    return undefined;
  }
  const chat =
    typeof front?.thread === "string"
      ? await chatOfSession(front.thread)
      : undefined;
  return recordInFront({
    ...(chat ? { chat } : {}),
    updated: front?.at,
  });
}

/** How long the workspace folder's chats may take to list for a first beta's thread. */
const FOLDER_CHATS_MS = 5000;

/** Each session's chat, read from the names of the chats' log files. */
async function sessionChats(
  chatsDir: string,
): Promise<(session: string) => string | undefined> {
  const map = new Map<string, string>();
  for (const chat of await fs.readdir(chatsDir).catch(() => [])) {
    for (const name of await fs
      .readdir(path.join(chatsDir, chat))
      .catch(() => [])) {
      if (name.startsWith("ses_") && name.endsWith(".jsonl")) {
        map.set(name.split(".")[0] ?? name, chat);
      }
    }
  }
  return (session) => map.get(session);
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

/** What the launch did to the memory files, for the boot log. */
export interface MemoryFrontMatterMoved {
  /** A line per memory whose front matter went into the store. */
  done: string[];
  /** Each file left as it was, with why. */
  left: { reason: string; where: string }[];
}

/**
 * Takes the front matter earlier builds wrote into each memory file (the
 * `chat` it was learned in and when it was `updated`) into the memory store,
 * and writes the file back as the memory's text alone, under any front
 * matter of anyone else's. A file left with neither text nor anyone else's
 * front matter is deleted.
 *
 * Every launch, since a build before this one, on another computer sharing
 * the workspace, writes front matter back; a file with none is read and left
 * alone. What a file says is taken as of when the file was last written, so
 * a memory saved since, on any device, outranks it.
 */
export async function moveMemoryFrontMatterToStore(
  rootDir: string,
  device: DeviceId,
  /** Where the chats are read: the local copy in the app. */
  chatsDir: string = workspaceLayout(rootDir).chatsDir,
): Promise<MemoryFrontMatterMoved> {
  const settled: MemoryFrontMatterMoved = { done: [], left: [] };
  const dir = path.join(rootDir, MEMORY_FOLDER_NAME);
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return settled;
  }
  // A thread is looked for in the local copy, then, where the copier has
  // not yet brought its chat in, by name in the workspace folder.
  const folderChatsDir = workspaceLayout(rootDir).chatsDir;
  let local: Promise<(session: string) => string | undefined> | undefined;
  let inFolder: Promise<(session: string) => string | undefined> | undefined;
  const chatOfSession = async (session: string) => {
    const found = (await (local ??= sessionChats(chatsDir)))(session);
    if (found !== undefined || chatsDir === folderChatsDir) {
      return found;
    }
    inFolder ??= readWithin(
      sessionChats(folderChatsDir),
      FOLDER_CHATS_MS,
      () => new Error("The workspace folder's chats took too long to list"),
    );
    return (await inFolder)(session);
  };
  for (const fileName of names.filter(isMemoryFileName).toSorted()) {
    const filePath = path.join(dir, fileName);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        continue;
      }
      const raw = await readTextPromptly(filePath, MEMORY_READ_MS);
      const { front, text } = splitMemoryFile(raw);
      if (!front || !Object.keys(front).some((key) => isOwnKey(front, key))) {
        continue;
      }
      const record = recordInFront(front) ??
        (await recordInBetaFront(front, chatOfSession)) ?? {
          updated: utcStamp(stat.mtime),
        };
      await writeMemoryRecords(
        dir,
        [{ at: stat.mtime.getTime(), fileName, record }],
        device,
      );
      if (!text && Object.keys(othersIn(raw)).length === 0) {
        await fs.rm(filePath, { force: true });
      } else {
        rewriteFileSync(filePath, (held) => {
          const now = held === undefined ? undefined : splitMemoryFile(held);
          return memoryFile({
            body: now?.text || text,
            others: othersIn(held ?? raw),
          });
        });
      }
      settled.done.push(
        `took ${fileName}'s front matter into the memory store`,
      );
    } catch (error) {
      settled.left.push({ reason: String(error), where: filePath });
    }
  }
  return settled;
}
