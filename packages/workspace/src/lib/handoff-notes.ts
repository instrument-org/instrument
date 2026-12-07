import { constants } from "node:fs";
import fs, { type FileHandle } from "node:fs/promises";
import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { type AbsolutePath, type ChatDir } from "../schemas/paths";
import { type StoreId } from "../schemas/store-id";
import {
  handoffNotesDir,
  handoffNotesPath,
  legacyHandoffNotesPath,
} from "./chat-dir-utils";
import { chatDir, sessionOfChat } from "./record-folders";
import { DeviceIdSchema } from "./records/device-id";
import { truncateWithoutSplitting } from "./sanitize-model-text";
import { noFollowFlag, nonBlockFlag } from "./open-flags";
import { getWorkspaceConfig } from "./workspace-config";
import { shellPath } from "./workspace-fs-layout";

/**
 * Where a session's handoff notes live on this device, as the agent spells
 * it, named once for both halves of the handoff.
 *
 * The agent is told to write here and the assembler reads from here, from
 * this one path, because the first version of this feature let each side
 * decide for itself and they did not agree. Told only that its working
 * directory outlives the conversation, an agent wrote `work/handoff-notes.md`
 * on one run and `work/handoff.md` on the next, and nothing downstream could
 * look for a name chosen fresh each time.
 *
 * In the chat's record folder (`handoffNotesPath`), in the one folder there
 * the agent may write: the notes are the agent's own record of the
 * conversation, not a deliverable the user asked for, and they go wherever
 * it goes. One file per session per device, so a task's notes never replace
 * the chat's, and a device writes only a file that carries its own id. The
 * folder is made before the path is handed to the agent
 * (`makeHandoffNotesFolder`), since nothing else in the record folder is the
 * agent's to make.
 */
export function agentHandoffNotesPath(
  chatId: ChatId,
  sessionId: StoreId.Session,
): string {
  return shellPath(ownNotesPath(chatId, sessionId));
}

function ownNotesPath(
  chatId: ChatId,
  sessionId: StoreId.Session,
): AbsolutePath {
  return handoffNotesPath(
    chatDir(chatId),
    sessionId,
    getWorkspaceConfig().deviceId,
  );
}

/**
 * Makes the chat's notes folder, which the agent writes in and cannot make.
 * Called before the agent is handed `agentHandoffNotesPath`. A chat whose
 * record folder is not there gets none, and a folder that could not be made
 * fails nothing: the request it is for goes on, and the notes are written
 * nowhere, as they would be with no notice at all.
 */
export async function makeHandoffNotesFolder(chatId: ChatId): Promise<void> {
  try {
    await fs.mkdir(handoffNotesDir(chatDir(chatId)));
  } catch {
    // Already there, or no record folder to make it in.
  }
}

/**
 * Characters of notes carried into a request after a rollover.
 *
 * Bounded because this rides on every request for the rest of the session, and
 * a note that grew without limit would reintroduce the growth the rollover just
 * reclaimed. Generous against what handoff notes actually run to, which is a
 * few hundred to a few thousand characters.
 */
const MAX_NOTES_CHARACTERS = 8000;

/**
 * What the agent left for whoever continues the session, if anything.
 *
 * Read at assembly time rather than carried in the transcript, because the
 * notes are a file the agent rewrites as the task moves and the freshest
 * version is the one worth sending. Absent, unreadable, or empty all return
 * undefined and say nothing: this augments a request, and no request should
 * fail because a note the agent may never have written is not there.
 */
export async function readHandoffNotes(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<string | undefined> {
  const contents = await readNewestNotes(chatId, sessionId);
  const trimmed = contents?.trim();
  if (trimmed === undefined || trimmed === "") {
    return undefined;
  }

  // Truncated with the character-aware cut rather than a plain slice: the
  // notice this feeds is appended after the outgoing sanitize pass, so half
  // an emoji left here would reach the provider on every later request.
  return trimmed.length > MAX_NOTES_CHARACTERS
    ? `${truncateWithoutSplitting(trimmed, MAX_NOTES_CHARACTERS)}\n\n[Notes truncated at ${MAX_NOTES_CHARACTERS.toLocaleString("en-US")} characters.]`
    : trimmed;
}

/**
 * Starts one session's notes, on this device, as another's stand: a task
 * from its chat's, so a task started after the chat rolled over keeps what
 * the chat wrote down, and a branch's from the chat it came from. Nothing
 * when the other session has none, over notes already there, or when they
 * cannot be written.
 */
export async function copyHandoffNotes(
  from: { chatId: ChatId; sessionId: StoreId.Session },
  to: { chatId: ChatId; sessionId: StoreId.Session },
): Promise<void> {
  const contents = await readNewestNotes(from.chatId, from.sessionId);
  if (contents === undefined) {
    return;
  }
  await makeHandoffNotesFolder(to.chatId);
  try {
    await fs.writeFile(ownNotesPath(to.chatId, to.sessionId), contents, {
      flag: "wx",
    });
  } catch {
    // Notes already there, or none could be written: the session starts
    // either way, with the notes it has.
  }
}

/**
 * The newest of a session's notes, as whichever device wrote them last, or,
 * for the chat's own session with none of its own yet, the one file the chat
 * kept before each session had its own. Never another session's: a task
 * starts from a copy of its chat's (`copyHandoffNotes`), and the chat never
 * reads a task's.
 */
async function readNewestNotes(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<string | undefined> {
  let dir: ChatDir;
  try {
    dir = chatDir(chatId);
  } catch {
    return undefined;
  }
  const names = await sessionNotesNames(handoffNotesDir(dir), sessionId);
  if (names.length === 0) {
    return sessionOfChat(chatId) === sessionId
      ? await readNotesFile(legacyHandoffNotesPath(dir))
      : undefined;
  }
  const opened = (
    await Promise.all(
      names.map((name) => openNotesFile(path.join(handoffNotesDir(dir), name))),
    )
  ).filter((each) => each !== undefined);
  try {
    const newest = opened.reduce<(typeof opened)[number] | undefined>(
      (best, each) =>
        best === undefined || each.mtimeMs > best.mtimeMs ? each : best,
      undefined,
    );
    return newest === undefined
      ? undefined
      : await newest.handle.readFile("utf8");
  } catch {
    return undefined;
  } finally {
    await Promise.all(opened.map((each) => each.handle.close()));
  }
}

/** The names in the notes folder of one session's notes, one per device. */
async function sessionNotesNames(
  dir: AbsolutePath,
  sessionId: StoreId.Session,
): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return [];
  }
  const prefix = `${sessionId}.`;
  return names.filter(
    (name) =>
      name.startsWith(prefix) &&
      name.endsWith(".md") &&
      DeviceIdSchema.safeParse(name.slice(prefix.length, -".md".length))
        .success,
  );
}

async function readNotesFile(file: string): Promise<string | undefined> {
  const opened = await openNotesFile(file);
  if (opened === undefined) {
    return undefined;
  }
  try {
    return await opened.handle.readFile("utf8");
  } catch {
    return undefined;
  } finally {
    await opened.handle.close();
  }
}

/**
 * Opens a notes file to read, or nothing for one that is not a plain file.
 * Nor is a link read through, since the file sits beside the chat's records
 * and the agent may put anything at its name: it is opened once, refusing a
 * link (`O_NOFOLLOW`), and the file opened is the one checked and read, so
 * nothing swapped in between a check and the read is read. The open does not
 * wait (`O_NONBLOCK`), so a pipe put there is passed over rather than held
 * open waiting for a writer.
 */
async function openNotesFile(
  file: string,
): Promise<{ handle: FileHandle; mtimeMs: number } | undefined> {
  let handle: FileHandle;
  try {
    handle = await fs.open(
      file,
      // Windows has neither flag, and no sandbox for the agent's programs
      // either, so it reads the file as it finds it.
      constants.O_RDONLY | noFollowFlag() | nonBlockFlag(),
    );
  } catch {
    return undefined;
  }
  try {
    const stat = await handle.stat();
    if (stat.isFile()) {
      return { handle, mtimeMs: stat.mtimeMs };
    }
  } catch {
    // Read as not there.
  }
  await handle.close();
  return undefined;
}
