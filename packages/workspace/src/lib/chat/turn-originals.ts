import path from "node:path";

import { changedFileNote } from "../../model-text/notes/changed-file-model-text";
import { type ChatId } from "../../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../../schemas/paths";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type StoreId } from "../../schemas/store-id";
import { keepVersion, type KeptVersion } from "../file-versions";
import { type KeptAnswer } from "../original-keeping-fs";
import { workDir, workFoldersRoot } from "../work-dir";
import { report } from "../reporter";
import { shellPath } from "../shell-path";
import { VERSIONS_FOLDER } from "./versions-folder";

type Entry = SessionMessageDataPart.FileVersionsDataPart["files"][number];

/**
 * What the chat recorded of a file before the turn, as `keepVersion` reads
 * it for a file going into the versions folder `folder` (`keptReader`), and
 * whether one of its turns recorded making it (`made`).
 */
export type ReadKept = (
  file: string,
  folder: string,
) => Promise<{
  kept: KeptVersion[];
  made: boolean;
  taken: ReadonlySet<string>;
}>;

/** The most files one turn keeps originals of, so a shell loop over a folder stops copying. */
const MOST_ORIGINALS = 100;

/** The most bytes of originals one turn keeps. */
const MOST_ORIGINAL_BYTES = 100 * 1024 * 1024;

/** The most files one turn records making, so a shell loop making a folder's worth stops adding. */
const MOST_MADE = 1000;

/** What each session's turn kept before first changing a file, until the turn records it. */
const pending = new Map<
  StoreId.Session,
  {
    bytes: number;
    /** The chat it is a turn of, once a write of it was seen. */
    chatId?: ChatId;
    files: Entry[];
    /** Files outside the work folder a write of the turn made. */
    made: AbsolutePath[];
    readKept: ReadKept;
    seen: Set<string>;
    /** What files changed since the chat last recorded them held when the turn began, by where each is. */
    start: ReadonlyMap<string, Uint8Array>;
  }
>();

export type Original = {
  /** What the file held, read through the agent's filesystem; absent for a path that is not a file yet. */
  bytes?: Uint8Array;
  chatId: ChatId;
  hostPath: string;
  /** Whether nothing was at the path, so the write makes the file. */
  isNew: boolean;
  sessionId: StoreId.Session;
};

/** Where a shell on another thread sends each original, to be kept on the thread that records the turn. */
let forwardOriginal: ((original: Original) => Promise<KeptAnswer>) | undefined;

export function setOriginalForwarder(
  next: (original: Original) => Promise<KeptAnswer>,
): void {
  forwardOriginal = next;
}

/**
 * Keeps what the file at `hostPath` held before a write first changed it in
 * this turn, and records it as the turn's starting point, which Undo puts
 * back: the file as it was before this chat touched it, or as the person
 * left it since. Called by the agent's filesystem before each write
 * (`originalKeepingFs`), whichever tool or command makes it. Contents the
 * chat already kept reuse that copy. A path that was not a file yet is
 * marked seen and kept nothing for, so the turn's own later writes to it
 * never pass for the person's; so is one in the chat's own work folder that
 * no reply handed over, since only the agent works there. A file held as the
 * turn began is kept as it was then, since a program the turn ran may have
 * written over it before the first write seen here. One
 * another turn of the chat's, still at work, has changed says so
 * (`otherTurnAtWork`), since nothing is recorded of that turn until it ends.
 * Past `MOST_ORIGINALS` files or `MOST_ORIGINAL_BYTES` a turn keeps no more.
 * Keeps nothing outside a turn (`beginTurnFileVersions`). A file the write
 * makes outside the work folder is recorded as the chat's (`made`), so a
 * later turn's write to it is not taken for a change to someone else's.
 * Resolves to whether the turn takes more, with a note for the agent when
 * the file kept is one the chat has no record of writing or making. Never
 * fails the write it guards.
 */
export async function keepOriginal(original: Original): Promise<KeptAnswer> {
  if (forwardOriginal) {
    return forwardOriginal(original);
  }
  const { chatId, hostPath, isNew, sessionId } = original;
  const turn = pending.get(sessionId);
  if (turn === undefined) {
    return { more: false };
  }
  const more = () =>
    turn.files.length < MOST_ORIGINALS && turn.bytes < MOST_ORIGINAL_BYTES;
  if (turn.seen.has(hostPath)) {
    return { more: more() };
  }
  turn.seen.add(hostPath);
  turn.chatId = chatId;
  const inWorkFolder = isInside(workDir(chatId), hostPath);
  if (isNew && !inWorkFolder && turn.made.length < MOST_MADE) {
    turn.made.push(AbsolutePathSchema.parse(hostPath));
  }
  const bytes = turn.start.get(hostPath) ?? original.bytes;
  if (
    bytes === undefined ||
    !more() ||
    turn.bytes + bytes.length > MOST_ORIGINAL_BYTES
  ) {
    return { more: more() };
  }
  const isChangedByAnother = [...pending.values()].some(
    (each) =>
      each !== turn && each.chatId === chatId && each.seen.has(hostPath),
  );
  let note: string | undefined;
  try {
    const folder = path.join(workDir(chatId), VERSIONS_FOLDER);
    const { made, ...known } = await turn.readKept(hostPath, folder);
    if (inWorkFolder && known.kept.length === 0) {
      return { more: more() };
    }
    const version = await keepVersion({
      file: hostPath,
      folder,
      ...known,
      read: () => Promise.resolve(bytes),
      within: workFoldersRoot(),
    });
    if (version?.copy !== undefined && known.kept.length === 0 && !made) {
      note = changedFileNote(shellPath(hostPath), shellPath(version.copy));
    }
    if (version?.copy !== undefined) {
      turn.bytes += version.size;
      turn.files.push({
        copy: AbsolutePathSchema.parse(version.copy),
        hash: version.hash,
        hostPath: AbsolutePathSchema.parse(hostPath),
        number: version.number,
        ...(isChangedByAnother && { otherTurnAtWork: true }),
        path: path.basename(hostPath),
        size: version.size,
      });
    }
  } catch (error) {
    report(error, { area: "file-versions" });
  }
  return { more: more(), ...(note !== undefined && { note }) };
}

/**
 * Starts a session's turn with no originals kept, so one kept by an earlier
 * turn whose end never ran, as when a stop's failsafe tore the agent down,
 * never passes for this turn's.
 * `readKept` says what the chat recorded of a file, which numbers its
 * original among its versions.
 */
export function beginTurnFileVersions(
  sessionId: StoreId.Session,
  readKept: ReadKept,
): void {
  pending.set(sessionId, {
    bytes: 0,
    files: [],
    made: [],
    readKept,
    seen: new Set(),
    start: new Map(),
  });
}

/** Holds what files changed before the session's turn contained as it began. */
export function setStartContents(
  sessionId: StoreId.Session,
  start: ReadonlyMap<string, Uint8Array>,
): void {
  const turn = pending.get(sessionId);
  if (turn) {
    turn.start = start;
  }
}

/** What the session's turn held of files as it began, by where each is; lets go of it. */
export function takeStartContents(
  sessionId: StoreId.Session,
): ReadonlyMap<string, Uint8Array> {
  const turn = pending.get(sessionId);
  const start = turn?.start ?? new Map<string, Uint8Array>();
  if (turn) {
    turn.start = new Map();
  }
  return start;
}

/**
 * The originals a session's turn kept and the files it made, which the
 * turn's end records; empties them.
 */
export function takeOriginals(sessionId: StoreId.Session): {
  files: Entry[];
  made: AbsolutePath[];
} {
  const turn = pending.get(sessionId);
  pending.delete(sessionId);
  return { files: turn?.files ?? [], made: turn?.made ?? [] };
}

function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}
