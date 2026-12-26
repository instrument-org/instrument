import { SETTINGS_FILE_NAME } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { parallel } from "radashi";

import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import {
  type AbsolutePath,
  AbsolutePathSchema,
  type ChatDir,
  ChatDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { WINDOW_ID } from "../schemas/window-id";
import { judgeChat, judgeChatNow, judgedStamp } from "./chat-deletion";
import { chatIndexReadOnFirstUse } from "./chat-index-first-use";
import {
  NO_PURGES,
  purgedChatKey,
  type Purges,
  purgesOf,
  readPurges,
} from "./purged-chats";
import { type MadeOver } from "./records/deletion";
import { type DeviceId } from "./records/device-id";
import { parseRecordFileName } from "./records/file-names";
import { TypedError } from "./errors";
import { removingBeside } from "./local-records/local-layout";
import { recordChanged } from "./record-changes";
import { shellPath } from "./shell-path";
import { getWorkspaceConfig } from "./workspace-config";
import { workspaceLayout } from "./workspace-layout";
import { keptByNameOnly, readHead, readText } from "./workspace-files";

/** What a read that passes over a file kept by name only answers for one. */
const NOT_HERE_YET: unique symbol = Symbol("not here yet");
type NotHereYet = typeof NOT_HERE_YET;

/**
 * Where every chat is, for the chats folder it was read from. A chat's folder
 * has a readable name of its own, so which session is its own is read from
 * its records (`chatSessionIn`). The index is read from disk once, by
 * `loadChatIndex`, before anything asks it, so every answer here is from
 * memory; it is kept current by whatever makes or trashes a chat. An id it
 * does not know is looked for on disk where a chat would be before it is
 * called not found, so a folder made behind its back is found; one moved
 * behind its back (the layout migration) calls `forgetChatFolders`. A folder
 * whose logs a sync service keeps by name only is read in the background,
 * waiting for them to download, and its chat added and said changed once
 * they have (`readWhenHere`). A chat's tasks are sessions
 * in its store, and its work is in its work folder (`workDir`), apart from
 * the record folder named here.
 *
 * A deleted chat's folder is still there, and its records say it is deleted
 * (`chat-deletion.ts`). It is no chat to any of these answers, as one whose
 * folder is gone is none, so what lists or opens chats leaves it out without
 * asking; `isChatDeleted`, `deletedChats`, `deletedChat` and `recordsDir` are
 * for the few that want it.
 */
interface Index {
  /** Each chat's one session, by its id. */
  chats: Map<ChatId, StoreId.Session>;
  /** Each deleted chat's one session and when it was deleted (`deletedAt`), by its id. */
  deleted: Map<ChatId, { at: number; session: StoreId.Session }>;
  /** The chats found deleted as the index was read, with no answer kept from before. */
  foundDeleted: ChatId[];
  /**
   * The chats deleted whose work is still being stopped: in no list, and
   * still a chat by its id to what stops it.
   */
  leaving: Set<ChatId>;
  /** The chats whose folders are being removed for good, in no list and no answer. */
  removing: Set<string>;
  /** Keeps answers for the next launch, where this one reads kept ones. */
  keep?: KeptDeletions["keep"] | undefined;
  /** Every purge the devices folder had when last read. */
  purges: Purges;
  root: string;
  /** What each chat was judged from, by its id (`judgedStamp`). */
  stamps: Map<ChatId, string>;
  /** Each chat's id, by its session. */
  sessions: Map<StoreId.Session, ChatId>;
}

let index: Index | undefined;

function emptyIndex(root: string, purges: Purges = NO_PURGES): Index {
  return {
    chats: new Map(),
    deleted: new Map(),
    foundDeleted: [],
    leaving: new Set(),
    purges,
    removing: new Set(),
    root,
    sessions: new Map(),
    stamps: new Map(),
  };
}

/** When each chat was deleted, null for one that is not, kept across launches by its session with what it was read from. */
export interface KeptDeletions {
  keep: (
    judged: {
      deletedAt: null | number;
      session: StoreId.Session;
      stamp: string;
    }[],
  ) => void;
  read: (
    session: StoreId.Session,
  ) => { deletedAt: null | number; stamp: string } | undefined;
}

/**
 * The record folders, by name, of chats whose conversation is still in the
 * database an earlier build kept, which a launch could not convert. Such a
 * folder reads as a chat with nothing in it, and anything written there is a
 * history the database does not hold, so the conversion could never run
 * under it. They are no chat to the index until a launch converts them, and
 * are listed in Settings > Storage meanwhile, like any folder that names no
 * session.
 */
let withheld: ReadonlySet<string> = new Set();

/**
 * Names the chats left on their database at this launch, replacing the last.
 * Called before `loadChatIndex` reads the index.
 */
export function withholdChats(folders: readonly string[]): void {
  withheld = new Set(folders);
}

/**
 * The chats this process was handed and the folder each is in, in a process
 * that is told its chat rather than reading the index (the bash worker,
 * handed the one its command runs in). Set, it is the whole answer: an id
 * not in it is not found, and the index is never read from disk.
 */
let handed: Map<ChatId, ChatDir> | undefined;

/** The deleted chats a process that is told its chat was told of. */
let handedDeleted: readonly ChatId[] | undefined;

/**
 * The folder a chat's records live in: its logs, settings files,
 * `attachments/` and handoff notes. An id no chat has, the window's among
 * them, throws `TypedError.NotFound` rather than naming a folder that is not
 * there; ask `resolveChat` where an unknown id is an answer rather than a
 * mistake.
 */
export function chatDir(id: ChatId): ChatDir {
  const given = handed?.get(id);
  if (given) {
    return given;
  }
  if (resolveChat(id) === undefined) {
    throw new TypedError.NotFound(`No chat has the id ${id}.`);
  }
  return folderOf(id);
}

/**
 * The folder a chat's records are in, as `chatDir` answers it, and a deleted
 * chat's too: for the records themselves, which a deleted chat is read from
 * and put back in.
 */
export function recordsDir(id: ChatId): ChatDir {
  // Resolved first, which looks on disk for an id the index does not know.
  return resolveChat(id) === undefined && isChatDeleted(id)
    ? folderOf(id)
    : chatDir(id);
}

/**
 * Whether any chat already has this id: ids are unique across the whole
 * workspace, so a name picked for a chat has to check every chat, and the
 * `tasks/` folder 1.x left, whose tasks keep their ids when they move into a
 * chat. A deleted chat keeps its id, and so does one a computer purged, whose
 * entry would take a new chat of the id for a copy of it. The window's id is
 * never free, since its scope goes by it.
 */
export function chatIdTaken(id: string): boolean {
  const parsed = ChatIdSchema.safeParse(id);
  if (!parsed.success) {
    return false;
  }
  const known = read();
  return (
    parsed.data === WINDOW_ID ||
    known.chats.has(parsed.data) ||
    known.purges.has(purgedChatKey(parsed.data)) ||
    known.removing.has(parsed.data) ||
    fs.existsSync(folderOf(parsed.data)) ||
    legacyTaskTaken(parsed.data)
  );
}

/** Whether 1.x left a task under this id, in a workspace that kept its tasks. */
function legacyTaskTaken(id: ChatId): boolean {
  const { legacyTasksDir } = getWorkspaceConfig();
  return (
    legacyTasksDir !== undefined && fs.existsSync(path.join(legacyTasksDir, id))
  );
}

/** Every chat's id. */
export function chatIds(): ChatId[] {
  const { chats, leaving } = read();
  return [...chats.keys()].filter((id) => !leaving.has(id));
}

/** Takes a chat just deleted out of every list, while what it was doing is stopped. */
export function leaveLists(id: ChatId): void {
  read().leaving.add(id);
}

/** Ends what `leaveLists` began: the chat is among the deleted, or listed again. */
export function doneLeaving(id: ChatId): void {
  read().leaving.delete(id);
}

/** Whether a chat was deleted and its work is still being stopped. */
export function isChatLeaving(id: ChatId): boolean {
  return read().leaving.has(id);
}

/**
 * Leaves a chat's folder, by its name, out of every answer while it is
 * removed for good (`remove-chat-folders.ts`).
 */
export function leaveOut(name: string): void {
  const known = read();
  const id = ChatIdSchema.safeParse(name);
  if (id.success) {
    forgetChat(id.data);
  }
  known.removing.add(name);
}

/** Ends `leaveOut`: the folder is gone, or is a chat again, found when next asked for. */
export function doneLeavingOut(name: string): void {
  read().removing.delete(name);
}

/** Whether a chat's folder, by its name, is being removed for good. */
export function isLeftOut(name: string): boolean {
  return read().removing.has(name);
}

/** Every deleted chat's id, whose folders are still here, the last deleted first. */
export function deletedChats(): readonly ChatId[] {
  return (
    handedDeleted ??
    [...read().deleted]
      .toSorted(([, a], [, b]) => b.at - a.at)
      .map(([id]) => id)
  );
}

/**
 * The deleted chats an earlier launch had not judged as they are, which may
 * have been deleted just before the app went.
 */
export function chatsFoundDeleted(): readonly ChatId[] {
  return read().foundDeleted;
}

/**
 * Keeps that the chats found deleted are, for the next launch not to find
 * them so again. Said once what their deletes left to do is done, so a
 * launch that goes before that leaves it to the next.
 */
export function keepFoundDeleted(): void {
  const { deleted, foundDeleted, keep, stamps } = read();
  keep?.(
    foundDeleted.flatMap((chat) => {
      const found = deleted.get(chat);
      const stamp = stamps.get(chat);
      return found && stamp !== undefined
        ? [{ deletedAt: found.at, session: found.session, stamp }]
        : [];
    }),
  );
}

/** Whether an id is a deleted chat's. */
export function isChatDeleted(id: ChatId): boolean {
  return read().deleted.has(id);
}

/** A deleted chat's session and when it was deleted (`deletedAt`), or none for an id that is not one's. */
export function deletedChat(
  id: ChatId,
): { at: number; session: StoreId.Session } | undefined {
  return read().deleted.get(id);
}

/** The chat a session is, or none for a session that is not a chat's. */
export function chatOfSession(sessionId: StoreId.Session): ChatId | undefined {
  return read().sessions.get(sessionId);
}

/** The folder every chat is in. */
export function chatsDir(): AbsolutePath {
  return getWorkspaceConfig().chatsDir;
}

/**
 * Where the chats are in the workspace folder (`.instrument/chats/`) and on
 * this computer, where it keeps a local copy of them apart: none where the
 * chats are read in the workspace folder itself.
 */
export function chatsCopy():
  | { folder: AbsolutePath; local: AbsolutePath }
  | undefined {
  const config = getWorkspaceConfig();
  const folder = AbsolutePathSchema.parse(
    workspaceLayout(config.rootDir).chatsDir,
  );
  return path.resolve(folder) === path.resolve(config.chatsDir)
    ? undefined
    : { folder, local: config.chatsDir };
}

/** {@link chatsCopy} as the agent's shell spells it, for the notes the model reads (`ModelNoteOptions.chatsCopy`). */
export function shellChatsCopy():
  | { folder: string; local: string }
  | undefined {
  const copy = chatsCopy();
  return (
    copy && { folder: shellPath(copy.folder), local: shellPath(copy.local) }
  );
}

/**
 * A file in the local copy of the chats at its place in the workspace
 * folder's `.instrument/chats/`, where the copier sends it; any other path
 * as it is.
 */
export function inWorkspaceFolderChats(file: AbsolutePath): AbsolutePath {
  const copy = chatsCopy();
  if (copy === undefined) {
    return file;
  }
  const under = path.relative(copy.local, file);
  return under.startsWith("..") || path.isAbsolute(under)
    ? file
    : AbsolutePathSchema.parse(path.join(copy.folder, under));
}

/** Drops a chat from the index once its folder is gone. */
export function forgetChat(id: ChatId): void {
  const known = read();
  known.deleted.delete(id);
  known.leaving.delete(id);
  known.stamps.delete(id);
  const sessionId = known.chats.get(id);
  if (sessionId) {
    known.chats.delete(id);
    known.sessions.delete(sessionId);
  }
}

/** Drops the index, for `loadChatIndex` to read from disk again. */
export function forgetChatFolders(): void {
  index = undefined;
}

/**
 * Reads the index of the chats in `root`, the config's chats folder unless
 * one is named, without waiting on a log a sync service keeps by name only:
 * a folder whose answer needs one is read in the background instead
 * (`readWhenHere`). Awaited before anything asks the index, which then
 * answers from memory. Which chats are deleted is read from `kept`, and
 * judged from the files of one it has no answer for, or an older one.
 */
export async function loadChatIndex(
  root: string = chatsDir(),
  { kept }: { kept?: KeptDeletions | undefined } = {},
): Promise<void> {
  const known = emptyIndex(root, await readPurges(devicesBeside(root)));
  known.removing = new Set(await dirsIn(removingBeside(root)));
  const skipped: string[] = [];
  const later: string[] = [];
  const names = (await dirsIn(root)).filter(
    (name) => !withheld.has(name) && !known.removing.has(name),
  );
  const sessions = await Promise.all(
    names.map((name) =>
      ChatIdSchema.safeParse(name).success
        ? sessionIn(path.join(root, name), "pass")
        : Promise.resolve(undefined),
    ),
  );
  for (const [at, name] of names.entries()) {
    const folder = path.join(root, name);
    const id = ChatIdSchema.safeParse(name);
    const session = sessions[at];
    if (session === NOT_HERE_YET) {
      later.push(folder);
    } else if (!id.success || session === undefined) {
      skipped.push(name);
    } else {
      add(known, id.data, session);
    }
  }
  await judgeAll(known, kept);
  if (skipped.length > 0) {
    console.warn(
      `Skipping chat folders with no session: ${skipped.join(", ")}`,
    );
  }
  index = known;
  for (const folder of later) {
    readWhenHere(known, folder);
  }
}

/** How many chats' files are read at once as the index loads. */
const JUDGED_AT_ONCE = 8;

/**
 * Puts every chat the index was read with among the listed ones or the
 * deleted, by the answer kept for it where its files are as they were then.
 */
async function judgeAll(
  known: Index,
  kept: KeptDeletions | undefined,
): Promise<void> {
  known.keep = kept?.keep;
  const judgedNow: Parameters<KeptDeletions["keep"]>[0] = [];
  await parallel(JUDGED_AT_ONCE, [...known.chats], async ([chat, session]) => {
    const stamp = await judgedStamp(judgedIn(known, chat, session));
    const answer = kept?.read(session);
    if (stamp !== undefined && answer?.stamp === stamp) {
      indexAs(known, chat, session, answer.deletedAt, stamp);
      return;
    }
    const judged = await judge(known, chat, session, stamp);
    if (typeof judged === "number") {
      known.foundDeleted.push(chat);
    } else if (stamp !== undefined && judged === null) {
      judgedNow.push({ deletedAt: null, session, stamp });
    }
  });
  kept?.keep(judgedNow);
}

function judgedIn(known: Index, chat: ChatId, session: StoreId.Session) {
  const { purges, root } = known;
  return { chat, dir: path.join(root, chat), purges, session };
}

/**
 * Judges a chat from its files and puts it where the answer says, with the
 * listed ones where a file of it could not be read. Answers as `judgeChat`
 * does. Without `hides`, one found deleted is left where it is.
 */
async function judge(
  known: Index,
  chat: ChatId,
  session: StoreId.Session,
  stamp: string | undefined,
  { hides = true }: { hides?: boolean } = {},
): Promise<null | number | undefined> {
  const deletedAt = await judgeChat(judgedIn(known, chat, session));
  if (typeof deletedAt === "number" && !hides) {
    return deletedAt;
  }
  // Not a chat that went while its files were read.
  if (known.chats.has(chat) || known.deleted.has(chat)) {
    indexAs(
      known,
      chat,
      session,
      deletedAt ?? null,
      deletedAt === undefined ? undefined : stamp,
    );
  }
  return deletedAt;
}

/** Puts a chat among the listed ones or the deleted. */
function indexAs(
  known: Index,
  chat: ChatId,
  session: StoreId.Session,
  deletedAt: null | number,
  stamp?: string,
): void {
  if (deletedAt === null) {
    known.deleted.delete(chat);
    add(known, chat, session);
  } else {
    known.chats.delete(chat);
    known.sessions.delete(session);
    known.deleted.set(chat, { at: deletedAt, session });
  }
  if (stamp === undefined) {
    known.stamps.delete(chat);
  } else {
    known.stamps.set(chat, stamp);
  }
}

/**
 * Judges a chat the index has again, from its files as they are, and answers
 * whether it is deleted. Without `hides`, a listed chat found deleted stays
 * listed, for what stops it while it is still a chat to everything that does.
 * What tells the lists is the caller's (`delete-chat.ts`).
 */
export async function judgeChatAgain(
  chat: ChatId,
  { hides = true }: { hides?: boolean } = {},
): Promise<boolean> {
  const known = read();
  const session = known.chats.get(chat) ?? known.deleted.get(chat)?.session;
  if (session === undefined) {
    return false;
  }
  const stamp = await judgedStamp(judgedIn(known, chat, session));
  const deletedAt = await judge(known, chat, session, stamp, { hides });
  return hides ? known.deleted.has(chat) : typeof deletedAt === "number";
}

/** The chats, listed and deleted, whose files are not as they were when last judged. */
export async function chatsToJudgeAgain(): Promise<ChatId[]> {
  const known = read();
  const changed: ChatId[] = [];
  const deleted = [...known.deleted].map(
    ([chat, { session }]) => [chat, session] as const,
  );
  for (const [chat, session] of [...known.chats, ...deleted]) {
    const stamp = await judgedStamp(judgedIn(known, chat, session));
    if (stamp !== undefined && stamp !== known.stamps.get(chat)) {
      changed.push(chat);
    }
  }
  return changed;
}

/** Reads the purges again, as the devices folder has them now, and answers them. */
export async function readPurgesAgain(): Promise<Purges> {
  const known = read();
  known.purges = await readPurges(devicesBeside(known.root));
  return known.purges;
}

/** What the purges of one chat had read, as the purges were last read. */
export function purgesOfChat(id: ChatId): readonly MadeOver[] {
  return purgesOf(read().purges, id);
}

/** The devices folder beside a chats folder, in the local copy and the workspace folder alike. */
function devicesBeside(root: string): string {
  return path.join(path.dirname(root), "devices");
}

/**
 * Takes a chat resolved by another process, and from then on answers only
 * for the chats handed in, without reading the disk.
 */
export function handChat(chat: { dir: ChatDir; id: ChatId }): void {
  (handed ??= new Map()).set(chat.id, chat.dir);
}

/** Takes the deleted chats as another process has them, in its order, for `deletedChats` to answer. */
export function handDeletedChats(deleted: readonly ChatId[]): void {
  handedDeleted = deleted;
}

/** Records a chat as it is made, and returns the folder it goes in. */
export function placeChat(id: ChatId, sessionId: StoreId.Session): ChatDir {
  const known = read();
  if (known.chats.has(id) || known.deleted.has(id)) {
    throw new Error(`A chat already has the id ${id}.`);
  }
  known.chats.set(id, sessionId);
  known.sessions.set(sessionId, id);
  return folderOf(id);
}

/**
 * An id as a chat's, or none for one no chat has, the window's among them.
 */
export function resolveChat(id: string): ChatId | undefined {
  const parsed = ChatIdSchema.safeParse(id);
  if (!parsed.success || parsed.data === WINDOW_ID) {
    return undefined;
  }
  if (handed) {
    return handed.has(parsed.data) ? parsed.data : undefined;
  }
  const known = read();
  return known.chats.has(parsed.data)
    ? parsed.data
    : discover(known, parsed.data);
}

/** The session a chat's record holds. */
export function sessionOfChat(id: ChatId): StoreId.Session | undefined {
  return read().chats.get(id);
}

/**
 * The chat's own session, read from the records in its folder: the session
 * that was not started from another one, which a log's header says. The
 * first line of each session's logs is read, oldest session first, until
 * one with no parent; the chat's own is almost always the oldest. Nothing a
 * device rewrites decides it, so a damaged file beside the logs cannot hide
 * a chat.
 *
 * A folder whose logs are all tasks' has none: a task's log can arrive by
 * sync before the chat's own, and the chat is found once that one does
 * rather than opened as the task.
 *
 * A folder with no logs yet is a chat still on its `chat.db`, which the
 * database converter retries at each launch; its `settings.json`, which
 * named the session before records did, is read for it, and nothing else
 * reads that file.
 */
export async function chatSessionIn(
  chatFolder: string,
): Promise<StoreId.Session | undefined> {
  const session = await sessionIn(chatFolder, "wait");
  return session === NOT_HERE_YET ? undefined : session;
}

/**
 * `chatSessionIn`, passing over a file a sync service keeps by name only
 * where `evicted` is `"pass"`: not here yet when the answer needs one.
 */
async function sessionIn(
  chatFolder: string,
  evicted: "pass" | "wait",
): Promise<NotHereYet | StoreId.Session | undefined> {
  const logs = logsBySession(await filesIn(chatFolder));
  if (logs.length === 0) {
    const text = await readOrNone(
      path.join(chatFolder, SETTINGS_FILE_NAME),
      evicted,
    );
    return text === NOT_HERE_YET ? text : sessionNamedIn(text);
  }
  for (const [session, names] of logs) {
    let missing = false;
    for (const name of names) {
      const head = await readOrNone(
        path.join(chatFolder, name),
        evicted,
        HEADER_BYTES,
      );
      if (head === NOT_HERE_YET) {
        missing = true;
      } else if (isRootHeader(firstLine(head))) {
        return session;
      }
    }
    // An older session than any read after it may be the chat's own.
    if (missing) {
      return NOT_HERE_YET;
    }
  }
  return undefined;
}

/**
 * `sessionIn` passing over a file a sync service keeps by name only, for
 * the synchronous `discover`: such a file is told by its metadata, and one
 * on disk is read from local disk.
 */
function sessionInNow(
  chatFolder: string,
): NotHereYet | StoreId.Session | undefined {
  const logs = logsBySession(listFiles(chatFolder));
  if (logs.length === 0) {
    const text = readNow(path.join(chatFolder, SETTINGS_FILE_NAME));
    return text === NOT_HERE_YET ? text : sessionNamedIn(text);
  }
  for (const [session, names] of logs) {
    let missing = false;
    for (const name of names) {
      const head = readNow(path.join(chatFolder, name), HEADER_BYTES);
      if (head === NOT_HERE_YET) {
        missing = true;
      } else if (isRootHeader(firstLine(head))) {
        return session;
      }
    }
    if (missing) {
      return NOT_HERE_YET;
    }
  }
  return undefined;
}

/** Each session's logs in a chat's folder, oldest session first. */
function logsBySession(files: string[]): [StoreId.Session, string[]][] {
  const logs = new Map<StoreId.Session, string[]>();
  for (const name of files.toSorted()) {
    const parsed = parseRecordFileName(name);
    if (parsed?.kind === "log" && parsed.copy === undefined) {
      logs.set(parsed.session, [...(logs.get(parsed.session) ?? []), name]);
    }
  }
  return [...logs].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Whether a log's first line is a session header that names no parent. Read
 * without the record schemas, which reach most of the package.
 */
function isRootHeader(line: string | undefined): boolean {
  if (line === undefined) {
    return false;
  }
  try {
    const value: unknown = JSON.parse(line);
    return (
      typeof value === "object" &&
      value !== null &&
      "t" in value &&
      value.t === "session" &&
      !("parent" in value)
    );
  } catch {
    return false;
  }
}

/** The first whole line of a file's text. */
function firstLine(text: string | undefined): string | undefined {
  const end = text?.indexOf("\n") ?? -1;
  return end === -1 ? undefined : text?.slice(0, end);
}

/**
 * Up to `bytes` of a file, or the whole of it, as text; none for one that
 * cannot be read.
 */
async function readOrNone(
  file: string,
  evicted: "pass" | "wait",
  bytes?: number,
): Promise<NotHereYet | string | undefined> {
  try {
    if (evicted === "pass" && keptByNameOnly(await fs.promises.stat(file))) {
      return NOT_HERE_YET;
    }
    return bytes === undefined
      ? await readText(file)
      : await readHead(file, bytes);
  } catch {
    return undefined;
  }
}

/* oxlint-disable studio/no-sync-content-read -- synchronous on purpose: discover runs under resolveChat, which is synchronous, and passes over a log kept by name only. */
/** `readOrNone` passing over a file kept by name only, synchronously. */
function readNow(
  file: string,
  bytes?: number,
): NotHereYet | string | undefined {
  let handle: number | undefined;
  try {
    if (keptByNameOnly(fs.statSync(file))) {
      return NOT_HERE_YET;
    }
    if (bytes === undefined) {
      return fs.readFileSync(file, "utf8");
    }
    handle = fs.openSync(file, "r");
    const buffer = Buffer.alloc(bytes);
    const bytesRead = fs.readSync(handle, buffer, 0, bytes, 0);
    return buffer.toString("utf8", 0, bytesRead);
  } catch {
    return undefined;
  } finally {
    if (handle !== undefined) {
      fs.closeSync(handle);
    }
  }
}
/* oxlint-enable studio/no-sync-content-read */

/** The session a chat's `settings.json` names, from builds before its records did. */
function sessionNamedIn(text: string | undefined): StoreId.Session | undefined {
  if (text === undefined) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  const session = StoreId.SessionSchema.safeParse(
    typeof parsed === "object" && parsed !== null && "chatSessionId" in parsed
      ? parsed.chatSessionId
      : undefined,
  );
  return session.success ? session.data : undefined;
}

function add(known: Index, id: ChatId, sessionId: StoreId.Session): void {
  known.chats.set(id, sessionId);
  known.sessions.set(sessionId, id);
}

/** The chat folders `readWhenHere` has yet to read. */
const waitingOn = new Set<string>();
let reading: Promise<void> = Promise.resolve();

/**
 * Reads a chat's folder whose logs a sync service keeps by name only,
 * waiting for them to download, then adds its chat to the index and says it
 * changed, so a list that left it out reads it again. One folder at a time,
 * so the downloads hold one of the thread pool's threads rather than all of
 * them.
 */
function readWhenHere(known: Index, folder: string): void {
  if (waitingOn.has(folder)) {
    return;
  }
  waitingOn.add(folder);
  reading = reading
    .then(async () => {
      const id = ChatIdSchema.safeParse(path.basename(folder));
      const sessionId = id.success ? await chatSessionIn(folder) : undefined;
      if (
        !id.success ||
        sessionId === undefined ||
        index !== known ||
        known.chats.has(id.data) ||
        known.deleted.has(id.data)
      ) {
        return;
      }
      add(known, id.data, sessionId);
      await judge(known, id.data, sessionId, undefined);
      if (known.chats.has(id.data)) {
        recordChanged(id.data, "session");
      }
    })
    .catch((error: unknown) => {
      console.warn(`Could not read the chat folder ${folder}`, error);
    })
    .finally(() => {
      waitingOn.delete(folder);
    });
}

/**
 * A chat the index has not heard of, looked for under `chats/`, where one
 * made behind its back would be. A folder whose records name no session is
 * unreachable as a chat until they do, and listed in Settings > Storage
 * meanwhile. One whose answer needs a log a sync service keeps by name only
 * is read in the background (`readWhenHere`), and its chat found once the
 * log downloads. A deleted chat is not found.
 */
function discover(known: Index, id: ChatId): ChatId | undefined {
  const folder = path.join(known.root, id);
  if (
    known.deleted.has(id) ||
    known.removing.has(id) ||
    withheld.has(id) ||
    !isDir(folder)
  ) {
    return undefined;
  }
  const sessionId = sessionInNow(folder);
  if (sessionId === NOT_HERE_YET) {
    readWhenHere(known, folder);
    return undefined;
  }
  if (sessionId === undefined) {
    return undefined;
  }
  const deletedAt = judgeChatNow(judgedIn(known, id, sessionId)) ?? null;
  indexAs(known, id, sessionId, deletedAt);
  return deletedAt === null ? id : undefined;
}

function folderOf(id: ChatId): ChatDir {
  return ChatDirSchema.parse(path.join(chatsDir(), id));
}

function isDir(folder: string): boolean {
  try {
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

/** How much of a log is read for its header, which is one short line. */
const HEADER_BYTES = 16 * 1024;

function listFiles(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function filesIn(dir: string): Promise<string[]> {
  try {
    return (await fs.promises.readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

async function dirsIn(dir: string): Promise<string[]> {
  try {
    return (await fs.promises.readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * The index of the config's chats folder, which `loadChatIndex` has read,
 * or which tests read here on its first use (`readChatIndexOnFirstUse`).
 */
function read(): Index {
  const root = chatsDir();
  if (handed) {
    // Nothing but what was handed in: an empty index, never a scan.
    return emptyIndex(root);
  }
  if (index?.root === root) {
    return index;
  }
  if (!chatIndexReadOnFirstUse()) {
    throw new Error(
      `The chat index of ${root} was asked for before loadChatIndex read it`,
    );
  }
  const known = emptyIndex(root);
  index = known;
  for (const name of listDirs(root)) {
    const id = ChatIdSchema.safeParse(name);
    if (id.success) {
      discover(known, id.data);
    }
  }
  return known;
}

function listDirs(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

/**
 * Whether a device, or any device when none is named, appended to one of its
 * logs in a chat's folder at or after `since` (epoch milliseconds), by the
 * logs' modified times.
 */
export async function chatLoggedSince(
  id: ChatId,
  device: DeviceId | undefined,
  since: number,
): Promise<boolean> {
  const dir = chatDir(id);
  const names = await fs.promises.readdir(dir).catch(() => []);
  for (const name of names) {
    const file = parseRecordFileName(name);
    if (
      file?.kind !== "log" ||
      (device !== undefined && file.device !== device) ||
      file.copy
    ) {
      continue;
    }
    const stats = await fs.promises
      .stat(path.join(dir, name))
      .catch(() => undefined);
    if (stats && stats.mtimeMs >= since) {
      return true;
    }
  }
  return false;
}
