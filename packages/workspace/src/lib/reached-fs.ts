import { randomUUID } from "node:crypto";
import { constants, openAsBlob } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import { noFollowFlag } from "./open-flags";
import { type ReachedPath } from "./workspace-fs-layout";

/**
 * File work the app does as itself, outside every sandbox, on a path a chat
 * named: only at a {@link ReachedPath}, which `reachedPath` answers once the
 * chat's rules allow the path where it really is. The code that acts for a
 * chat imports no `node:fs` (the lint rule in this package's oxlint config),
 * so its file work goes through here, `ToolFs`, or `own-file.ts`.
 *
 * A link swapped in between the check and the work is a race with another
 * program, which the threat model leaves out; Node has no `openat` to close
 * it.
 */

export function readReachedFile(file: ReachedPath): Promise<Buffer> {
  return fs.readFile(file);
}

/**
 * `file` as a body to send, read from the disk as it goes out and again each
 * time it is sent. Sending it fails where the file changed since.
 */
export function blobOfReached(file: ReachedPath, type: string): Promise<Blob> {
  return openAsBlob(file, { type });
}

export function statReached(file: ReachedPath) {
  return fs.stat(file);
}

/** Opens `file` for reading, refusing a link at its name. */
export function openReachedFile(file: ReachedPath): Promise<fs.FileHandle> {
  return fs.open(file, constants.O_RDONLY | noFollowFlag());
}

/**
 * Copies `from`, a file of the app's own, over `to`, as a clone where the
 * disk makes one.
 */
export async function copyOnto(from: string, to: ReachedPath): Promise<void> {
  await fs.copyFile(from, to, constants.COPYFILE_FICLONE);
}

/**
 * Makes the folders `file` goes in, where they are missing. Each is on the
 * way to a path reached for writing, and a missing folder has no link in
 * it to follow.
 */
export async function makeFoldersFor(file: ReachedPath): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
}

/**
 * Replaces `name` in `folder` whole where what is there differs: written to
 * a temp name beside it, then renamed over it, so a program starting at the
 * same moment reads one version or the other, and a link at the name is
 * replaced rather than followed.
 */
export async function replaceReachedFile(
  folder: ReachedPath,
  name: string,
  content: string,
): Promise<void> {
  const file = path.join(folder, name);
  const current = await fs
    .readFile(file, {
      encoding: "utf8",
      flag: constants.O_RDONLY | noFollowFlag(),
    })
    .catch(() => undefined);
  if (current === content) {
    return;
  }
  const temporary = `${file}.${randomUUID()}.tmp`;
  await fs.writeFile(temporary, content, { flag: "wx" });
  await fs.rename(temporary, file).catch(async (error: unknown) => {
    await fs.rm(temporary, { force: true });
    throw error;
  });
}
