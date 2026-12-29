import { errAsync, ResultAsync } from "neverthrow";
import { lstatSync, readdirSync, renameSync, rmdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { parallel } from "radashi";

import { type WorkspaceActorRef } from "../machines/workspace";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { type WorkspaceConfig } from "../types";
import { absolutePathJoin } from "./absolute-path-join";
import { listChatBackgroundProcesses } from "./background-processes";
import { listedChats } from "./chat/chats";
import { VERSIONS_FOLDERS } from "./chat/versions-folder";
import { TypedError } from "./errors";
import { pathExists } from "./path-exists";
import { resolveChat } from "./record-folders";
import { rmrf, toTrash } from "./trash-folder";
import { ownWorkFolder, workDir, workFoldersRoot } from "./work-dir";
import { getWorkspaceConfig } from "./workspace-config";

/** Work folders sized at once. */
const FOLDER_LIMIT = 4;

/** Files sized at once within one folder. */
const STAT_BATCH = 64;

/**
 * Where a work folder waits on its way to the Trash, in `workFoldersRoot`
 * so the move there is a rename on the same disk, and outside every
 * workspace's own folder of work folders, which nothing lists it in.
 */
const TRASHING_DIR = ".trashing";

/** The chats whose work folder is on its way to the Trash or back, which a listing leaves where they are. */
const moving = new Set<string>();

/** One chat's work folder on this computer: its chat, and the bytes of the files in it but its versions. */
export interface WorkingFiles {
  bytes: number;
  chatId: ChatId;
  /** When the chat's last message was sent or answered, in ms. */
  lastMessageAt: number;
  /** The work folder. */
  path: AbsolutePath;
  title: string;
}

/**
 * Every chat's work folder on this computer with files in it, biggest
 * first, by the chat it is for. A folder of no listed chat, an empty one
 * and one reached through a link are left out. Finishes moving any folder a
 * move to the Trash left on its way when the app ended.
 */
export async function listWorkingFiles(
  workspaceConfig: WorkspaceConfig = getWorkspaceConfig(),
): Promise<WorkingFiles[]> {
  await trashLeftovers(workspaceConfig);
  let names: string[];
  try {
    names = await fs.readdir(workspaceConfig.workFoldersDir);
  } catch {
    return [];
  }
  const ids = names.flatMap((name) => {
    const id = ChatIdSchema.safeParse(name);
    return id.success && resolveChat(id.data) !== undefined ? [id.data] : [];
  });
  const rows = await listedChats(ids);
  const sized = await parallel({ limit: FOLDER_LIMIT }, ids, async (id) => {
    const row = rows.get(id);
    if (!row) {
      return undefined;
    }
    const dir = workDir(id);
    try {
      ownWorkFolder(dir);
    } catch {
      return undefined;
    }
    const bytes = await folderBytes(dir);
    if (bytes === 0) {
      return undefined;
    }
    return {
      bytes,
      chatId: id,
      lastMessageAt: Math.max(row.lastUserMessageAt, row.lastReplyAt ?? 0),
      path: dir,
      title: row.title,
    } satisfies WorkingFiles;
  });
  return sized
    .filter((each) => each !== undefined)
    .toSorted((a, b) => b.bytes - a.bytes);
}

/**
 * Moves a chat's work folder to the Trash, leaving the chat and the versions
 * it kept of files it changed, which the chat restores them from. Refused while anything of the
 * chat's is at work, as `reapWorkDir` is. Answers the Trash's id for
 * `putBackWorkingFiles`, or null when it can't come back from there.
 *
 * The folder is first renamed aside, synchronously from the check, so no
 * command of the chat's starts in it on its way out; a package folder is
 * then deleted, since on Windows the Trash
 * refuses one made of hard links.
 */
export function trashWorkingFiles({
  chatId,
  workspaceConfig,
  workspaceRef,
}: {
  chatId: ChatId;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}): ResultAsync<{ putBack: null | string }, TypedError.Type> {
  if (resolveChat(chatId) === undefined) {
    return errAsync(
      new TypedError.NotFound("That chat is not there any more."),
    );
  }
  if (chatAtWork(chatId, workspaceRef)) {
    return errAsync(
      new TypedError.Conflict(
        "This chat is working. Try again when it’s done.",
      ),
    );
  }
  const work = workDir(chatId);
  let aside: AbsolutePath;
  try {
    ownWorkFolder(work);
    aside = asideOf(chatId);
    ownWorkFolder(path.dirname(aside), { make: true });
    renameSync(work, aside);
    if (VERSIONS_FOLDERS.some((name) => isThere(path.join(aside, name)))) {
      ownWorkFolder(work, { make: true });
      moveVersions(aside, work);
    }
  } catch (error) {
    return errAsync(
      new TypedError.FileSystem(
        error instanceof Error ? error.message : "Unknown error",
        { cause: error },
      ),
    );
  }
  moving.add(chatId);
  return ResultAsync.fromPromise(
    (async () => {
      const packages = absolutePathJoin(aside, "node_modules");
      if (await pathExists(packages)) {
        await rmrf(packages).catch((error: unknown) => {
          workspaceConfig.captureException(error);
        });
      }
      try {
        const putBack = await toTrash(workspaceConfig, aside);
        removeHolder(aside);
        return { putBack };
      } catch (error) {
        // Back where it was, unless a command made the folder again meanwhile.
        try {
          bringBack(aside, work);
          removeHolder(aside);
        } catch {
          // Left aside, which the next listing moves to the Trash.
        }
        throw error;
      } finally {
        moving.delete(chatId);
      }
    })(),
    (error: unknown) =>
      new TypedError.FileSystem(
        error instanceof Error ? error.message : "Unknown error",
        { cause: error },
      ),
  );
}

/**
 * Puts back a work folder `trashWorkingFiles` moved, by the id it answered.
 * A folder the chat made again meanwhile is let go if it has nothing but
 * versions, which join the rest; one with other files in it keeps its place, the one put back goes to the Trash again,
 * and this throws with why. Refused while the chat is at work, whose shell
 * may be in the folder it made again, and the files stay in the Trash.
 */
export async function putBackWorkingFiles({
  chatId,
  putBack,
  workspaceConfig,
  workspaceRef,
}: {
  chatId: ChatId;
  putBack: string;
  workspaceConfig: WorkspaceConfig;
  workspaceRef: WorkspaceActorRef;
}): Promise<void> {
  const { putBackFromTrash } = workspaceConfig;
  if (!putBackFromTrash || resolveChat(chatId) === undefined) {
    throw new Error("Those files can’t be restored.");
  }
  if (chatAtWork(chatId, workspaceRef)) {
    throw new Error(
      "This chat started working, so its files are still in the Trash.",
    );
  }
  // The Trash puts it back where it went from, which has to be there.
  const aside = asideOf(chatId);
  moving.add(chatId);
  try {
    ownWorkFolder(path.dirname(aside), { make: true });
    await putBackFromTrash(putBack);
    const work = workDir(chatId);
    try {
      bringBack(aside, work);
    } catch (error) {
      await toTrash(workspaceConfig, aside).catch(() => null);
      throw new Error("This chat has made new files since.", { cause: error });
    }
  } finally {
    removeHolder(aside);
    moving.delete(chatId);
  }
}

/** Whether anything is at `file`, a link included. */
function isThere(file: string): boolean {
  return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

/** Moves the versions a chat kept from one folder to another that has none, by renames. */
function moveVersions(from: string, to: string) {
  for (const name of VERSIONS_FOLDERS) {
    if (isThere(path.join(from, name))) {
      renameSync(path.join(from, name), path.join(to, name));
    }
  }
}

/**
 * Makes the folder set aside the chat's work folder again, with the versions
 * that stayed. Throws, changing nothing, where the work folder has anything
 * else in it. Synchronous, so no command of the chat's starts partway.
 */
function bringBack(aside: string, work: string) {
  if (isThere(work)) {
    // oxlint-disable-next-line studio/no-sync-content-read -- a work folder is on local disk, and nothing may start in it partway
    const stayed = readdirSync(work);
    if (
      stayed.some(
        (name) =>
          !VERSIONS_FOLDERS.includes(name) || isThere(path.join(aside, name)),
      )
    ) {
      throw new Error("The chat has made new files.");
    }
    moveVersions(work, aside);
    rmdirSync(work);
  }
  renameSync(aside, work);
}

/** Whether a session of the chat, its tasks' included, or a command it left running is at work. */
function chatAtWork(chatId: ChatId, workspaceRef: WorkspaceActorRef): boolean {
  const { context } = workspaceRef.getSnapshot();
  if (context.chatsBeingTrashed.includes(chatId)) {
    return true;
  }
  const running = (context.sessionRefsByChatId.get(chatId) ?? []).some(
    (ref) => ref.getSnapshot().status === "active",
  );
  return (
    running ||
    listChatBackgroundProcesses(chatId).some((job) => job.status === "running")
  );
}

/** Moves to the Trash what a move left on its way when the app ended. */
async function trashLeftovers(workspaceConfig: WorkspaceConfig) {
  const holders = absolutePathJoin(
    AbsolutePathSchema.parse(workFoldersRoot()),
    TRASHING_DIR,
  );
  let names: string[];
  try {
    names = await fs.readdir(holders);
  } catch {
    return;
  }
  for (const holder of names) {
    if (moving.has(holder)) {
      continue;
    }
    const dir = absolutePathJoin(holders, holder);
    try {
      ownWorkFolder(dir);
      for (const name of await fs.readdir(dir)) {
        await toTrash(workspaceConfig, absolutePathJoin(dir, name));
      }
      rmdirSync(dir);
    } catch (error) {
      workspaceConfig.captureException(error);
    }
  }
}

/** Removes the folder a work folder waited in, once it is empty. */
function removeHolder(aside: string) {
  try {
    rmdirSync(path.dirname(aside));
  } catch {
    // Something else is in it, which the next listing takes care of.
  }
}

/**
 * Where a chat's work folder waits on its way to the Trash: in a folder of
 * the chat's own, so it goes to the Trash under the chat's id and comes back
 * there.
 */
function asideOf(chatId: ChatId): AbsolutePath {
  return absolutePathJoin(
    AbsolutePathSchema.parse(workFoldersRoot()),
    TRASHING_DIR,
    chatId,
    chatId,
  );
}

/**
 * The bytes of the files under `dir`, a work folder, but the chat's versions.
 * The walk goes only into real folders,
 * never through a link, since a link can lead anywhere on the computer
 * (Documents, the whole disk). It lists one folder at a time rather than
 * with `recursive`, which follows links to folders in some Node versions,
 * and a folder it can't read leaves only that folder out.
 */
async function folderBytes(dir: string): Promise<number> {
  // A file with several names in the folder (Cargo links its builds) counts
  // once, as `du` counts it.
  const counted = new Set<string>();
  let total = 0;
  // Each folder's files are sized as it is listed, so what is held at once
  // is one folder's names and the folders still to list, however many files
  // the whole has.
  const folders = [dir];
  for (
    let folder = folders.pop();
    folder !== undefined;
    folder = folders.pop()
  ) {
    const entries = await fs
      .readdir(folder, { withFileTypes: true })
      .catch(() => []);
    const files: string[] = [];
    for (const entry of entries) {
      const entryPath = path.join(folder, entry.name);
      if (folder === dir && VERSIONS_FOLDERS.includes(entry.name)) {
        continue;
      }
      if (entry.isDirectory()) {
        folders.push(entryPath);
      } else if (entry.isFile()) {
        files.push(entryPath);
      }
    }
    for (let at = 0; at < files.length; at += STAT_BATCH) {
      const stats = await Promise.all(
        files
          .slice(at, at + STAT_BATCH)
          .map((file) => fs.lstat(file, { bigint: true }).catch(() => null)),
      );
      for (const stat of stats) {
        if (stat === null) {
          continue;
        }
        if (stat.nlink > 1n) {
          const id = `${stat.dev}:${stat.ino}`;
          if (counted.has(id)) {
            continue;
          }
          counted.add(id);
        }
        total += Number(stat.size);
      }
    }
  }
  return total;
}
