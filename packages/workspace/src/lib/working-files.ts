import { errAsync, okAsync, ResultAsync } from "neverthrow";
import { lstatSync, readdirSync, renameSync, rmdirSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { parallel } from "radashi";

import { type Workspace } from "./workspace";
import { publisher } from "../rpc/publisher";
import { type ChatId, ChatIdSchema } from "../schemas/chat-id";
import { type AbsolutePath, AbsolutePathSchema } from "../schemas/paths";
import { absolutePathJoin } from "./absolute-path-join";
import { listChatBackgroundProcesses } from "./background-processes";
import { listedChats } from "./chat/chats";
import { VERSIONS_FOLDERS } from "./chat/versions-folder";
import { TypedError } from "./errors";
import { pathExists } from "./path-exists";
import { resolveChat } from "./record-folders";
import { rmrf, toTrash, withOwnWatchesClosed } from "./trash-folder";
import { ownWorkFolder, workDir, workFoldersRoot } from "./work-dir";
import { workspacePlaces } from "./workspace-places";
import { type WorkspaceTrash } from "./workspace-trash";
import { report } from "./reporter";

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

/** The moves to the Trash under way, by chat. */
const trashing = new Map<
  ChatId,
  ResultAsync<TrashedWorkingFiles, TypedError.Type>
>();

/** One chat's work folder on this computer: its chat, and the bytes of the files in it but its versions. */
export interface WorkingFiles {
  bytes: number;
  chatId: ChatId;
  /** How many files those bytes are, however deep in the folder. */
  files: number;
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
  workspace: Workspace,
  trash: WorkspaceTrash,
): Promise<WorkingFiles[]> {
  await trashLeftovers(trash);
  let names: string[];
  try {
    names = await fs.readdir(workspacePlaces().workFoldersDir);
  } catch {
    return [];
  }
  const ids = names.flatMap((name) => {
    const id = ChatIdSchema.safeParse(name);
    return id.success && resolveChat(id.data) !== undefined ? [id.data] : [];
  });
  return (await sizedFolders(ids, workspace)).toSorted(
    (a, b) => b.bytes - a.bytes,
  );
}

/** The work folders of these chats with files in them, as a listing has them. */
async function sizedFolders(
  ids: ChatId[],
  workspace: Workspace,
): Promise<WorkingFiles[]> {
  const rows = await listedChats(workspace, ids);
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
    const { bytes, files } = await folderSize(dir);
    if (bytes === 0) {
      return undefined;
    }
    return {
      bytes,
      chatId: id,
      files,
      lastMessageAt: Math.max(row.lastUserMessageAt, row.lastReplyAt ?? 0),
      path: dir,
      title: row.title,
    } satisfies WorkingFiles;
  });
  return sized.filter((each) => each !== undefined);
}

/** What a move to the Trash did. */
interface TrashedWorkingFiles {
  /** False where the files were gone already, as another window's move leaves them. */
  moved: boolean;
  /** The Trash's id for `putBackWorkingFiles`, or null where nothing can come back. */
  putBack: null | string;
}

/**
 * Moves a chat's work folder to the Trash, leaving the chat and the versions
 * it kept of files it changed, which the chat restores them from. Refused while anything of the
 * chat's is at work, as `reapWorkDir` is. With no files there but versions,
 * there is nothing to move, which is no failure; asked while another move of
 * the same folder is under way, that is so only once that one has worked.
 *
 * The folder is first renamed aside, synchronously from the check, so no
 * command of the chat's starts in it on its way out; a package folder is
 * then deleted, since on Windows the Trash
 * refuses one made of hard links.
 */
export function trashWorkingFiles({
  chatId,
  trash,
  workspace,
}: {
  chatId: ChatId;
  trash: WorkspaceTrash;
  workspace: Workspace;
}): ResultAsync<TrashedWorkingFiles, TypedError.Type> {
  if (resolveChat(chatId) === undefined) {
    return errAsync(
      new TypedError.NotFound("That chat is not there any more."),
    );
  }
  const underWay = trashing.get(chatId);
  if (underWay) {
    return underWay.map(() => ({ moved: false, putBack: null }));
  }
  const move = new ResultAsync(
    withOwnWatchesClosed(
      workDir(chatId),
      async () => await setAsideAndTrash({ chatId, trash, workspace }),
    ).finally(() => {
      trashing.delete(chatId);
    }),
  );
  trashing.set(chatId, move);
  return move;
}

/** `trashWorkingFiles`, once nothing of the app's own is open in the folder. */
function setAsideAndTrash({
  chatId,
  trash,
  workspace,
}: {
  chatId: ChatId;
  trash: WorkspaceTrash;
  workspace: Workspace;
}): ResultAsync<TrashedWorkingFiles, TypedError.Type> {
  if (chatAtWork(chatId, workspace)) {
    return errAsync(
      new TypedError.Conflict(
        "This chat is working. Try again when it’s done.",
      ),
    );
  }
  const work = workDir(chatId);
  let aside: AbsolutePath;
  try {
    if (!hasFiles(work)) {
      // Deleted outside the app, maybe, which no window has heard of.
      publisher.publish("workingFiles.changed", { chatId, files: null });
      return okAsync({ moved: false, putBack: null });
    }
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
          report(error);
        });
      }
      try {
        const putBack = await toTrash(trash, aside);
        removeHolder(aside);
        publisher.publish("workingFiles.changed", { chatId, files: null });
        return { moved: true, putBack };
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
  trash,
  workspace,
}: {
  chatId: ChatId;
  putBack: string;
  trash: WorkspaceTrash;
  workspace: Workspace;
}): Promise<void> {
  if (resolveChat(chatId) === undefined) {
    throw new Error("Those files can’t be restored.");
  }
  if (chatAtWork(chatId, workspace)) {
    throw new Error(
      "This chat started working, so its files are still in the Trash.",
    );
  }
  // The Trash puts it back where it went from, which has to be there.
  const aside = asideOf(chatId);
  moving.add(chatId);
  try {
    ownWorkFolder(path.dirname(aside), { make: true });
    await trash.putBack(putBack);
    const work = workDir(chatId);
    try {
      await withOwnWatchesClosed(work, () => {
        bringBack(aside, work);
        return Promise.resolve();
      });
    } catch (error) {
      await toTrash(trash, aside).catch(() => null);
      throw new Error("This chat has made new files since.", { cause: error });
    }
  } finally {
    removeHolder(aside);
    moving.delete(chatId);
  }
  try {
    const [files] = await sizedFolders([chatId], workspace);
    if (files) {
      publisher.publish("workingFiles.changed", { chatId, files });
    }
  } catch (error) {
    report(error);
  }
}

/** Whether anything is at `file`, a link included. */
function isThere(file: string): boolean {
  return lstatSync(file, { throwIfNoEntry: false }) !== undefined;
}

/** Whether a work folder has anything but the chat's versions in it. Throws where it is reached through a link. */
function hasFiles(work: string): boolean {
  if (!isThere(work)) {
    return false;
  }
  ownWorkFolder(work);
  // oxlint-disable-next-line studio/no-sync-content-read -- a work folder is on local disk, and nothing may start in it before it is renamed
  return readdirSync(work).some((name) => !VERSIONS_FOLDERS.includes(name));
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
function chatAtWork(chatId: ChatId, workspace: Workspace): boolean {
  if (workspace.chatsBeingTrashed.includes(chatId)) {
    return true;
  }
  const running = (workspace.sessionRefsByChatId.get(chatId) ?? []).some(
    (ref) => ref.getSnapshot().status === "active",
  );
  return (
    running ||
    listChatBackgroundProcesses(chatId).some((job) => job.status === "running")
  );
}

/** Moves to the Trash what a move left on its way when the app ended. */
async function trashLeftovers(trash: WorkspaceTrash) {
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
        await toTrash(trash, absolutePathJoin(dir, name));
      }
      rmdirSync(dir);
    } catch (error) {
      report(error);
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
 * The files under `dir`, a work folder, but the chat's versions: how many
 * there are and their bytes.
 * The walk goes only into real folders,
 * never through a link, since a link can lead anywhere on the computer
 * (Documents, the whole disk). It lists one folder at a time rather than
 * with `recursive`, which follows links to folders in some Node versions,
 * and a folder it can't read leaves only that folder out.
 */
async function folderSize(
  dir: string,
): Promise<{ bytes: number; files: number }> {
  // A file with several names in the folder (Cargo links its builds) counts
  // once, as `du` counts it.
  const counted = new Set<string>();
  let total = 0;
  let count = 0;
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
        count += 1;
      }
    }
  }
  return { bytes: total, files: count };
}
