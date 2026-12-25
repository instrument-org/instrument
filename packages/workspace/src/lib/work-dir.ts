import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { type ChatId } from "../schemas/chat-id";
import { WINDOW_ID } from "../schemas/window-id";
import { type WorkDir, WorkDirSchema } from "../schemas/paths";
import { noFollowFlag } from "./open-flags";
import { openOwnFile, openOwnFileToRead, ownFolder } from "./own-file";
import { recordsDir } from "./record-folders";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * The folder a chat works in on this computer: the agent's working directory,
 * where its shell, scripts and file tools run, and where its spills and
 * downloads land. A chat's tasks work in it too. It sits in the
 * workspace's folder in `~/.instrument/work/` (`workFoldersDir`), apart from
 * the chat's records (`chatDir`) and from the app's own data. The chat's first
 * command makes it, and a later one makes it again, empty, once it was
 * removed: by the person, or by the app when the chat came to rest with
 * nothing in it (`reapWorkDir`). A deleted chat keeps its own, for the files
 * a tab on it shows. An id no chat has throws `TypedError.NotFound`, as
 * `recordsDir` does; the window's, which reads paths where no chat is in
 * view, has one as a chat's would be.
 */
export function workDir(id: ChatId): WorkDir {
  // Asked first for the id alone: it names no folder for a chat that is not
  // there.
  if (id !== WINDOW_ID) {
    recordsDir(id);
  }
  return WorkDirSchema.parse(
    path.join(getWorkspaceConfig().workFoldersDir, id),
  );
}

/**
 * The folder every workspace's work folders are in (`~/.instrument/work`).
 * A program the agent runs can change anything in it, rename a work folder
 * and put a link in its place included, and nothing its parent has. What
 * the app writes, reads or removes as itself in a work folder is checked
 * from here down for links (`ownFolder`).
 */
export function workFoldersRoot(): string {
  return path.dirname(getWorkspaceConfig().workFoldersDir);
}

/**
 * Checks that nothing from {@link workFoldersRoot} down to `dir`, a folder
 * in a chat's work folder, is a link, making the folders that are missing
 * where `make` asks; throws where one is (`ownFolder`).
 */
export function ownWorkFolder(
  dir: string,
  { make = false }: { make?: boolean } = {},
): void {
  ownFolder({ dir, folder: workFoldersRoot(), make });
}

/**
 * Removes `dir`, a folder the app makes as itself in a chat's work folder,
 * and makes it again empty. A link at its name is what goes, never what it
 * leads to, and nothing above it may be one (`ownWorkFolder`).
 */
export async function emptyOwnWorkFolder(dir: string): Promise<void> {
  ownWorkFolder(path.dirname(dir), { make: true });
  await fs.rm(dir, { force: true, recursive: true });
  ownWorkFolder(dir, { make: true });
}

/**
 * Writes a file the app makes as itself in a chat's work folder (a spill, a
 * print preview): nothing from {@link workFoldersRoot} down to its folder
 * may be a link (`ownWorkFolder`, which makes the folders), and the file's
 * own name is opened without following one.
 */
export async function writeOwnWorkFile(
  file: string,
  data: string | Uint8Array,
  { signal }: { signal?: AbortSignal } = {},
): Promise<void> {
  ownWorkFolder(path.dirname(file), { make: true });
  await fs.writeFile(file, data, {
    flag:
      constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_TRUNC |
      noFollowFlag(),
    ...(signal && { signal }),
  });
}

/**
 * Opens a file the app makes as itself in a chat's work folder for a
 * program it starts to write into, as {@link writeOwnWorkFile} writes one.
 */
export function openOwnWorkFileToWrite(file: string): number {
  return openOwnFile({
    file,
    flags: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC,
    folder: workFoldersRoot(),
    make: true,
  });
}

/** Reads back a file the app made in a chat's work folder, as text. */
export async function readOwnWorkFile(file: string): Promise<string> {
  const handle = await openOwnFileToRead({ file, folder: workFoldersRoot() });
  try {
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}
