import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** The least a file is cloned for on macOS: a smaller one is copied sooner than the programs that clone it start. */
export const LEAST_CLONED_BYTES = 1024 * 1024;

/**
 * Copies a file to `to`, a temporary name of the caller's in a folder that
 * is there, sharing the original's disk space where the disk can until one
 * of the two changes. Answers `cloned` where macOS did, which writes none of
 * its bytes. Either way the copy has the original's permissions and none of
 * its locked or hidden flags, extended attributes (quarantine, tags) or
 * modified time.
 *
 * Node's own clone flag works on Linux (Btrfs, XFS) and does nothing on
 * macOS, so there `cp` clones a file of {@link LEAST_CLONED_BYTES} or more
 * whose copy is on the same volume. Where anything about that fails, Node
 * copies it, and what is wrong with the file is that copy's to say: one
 * kept by name only fails with EDEADLK in a process that turned off
 * downloading on read, which the programs started here inherit.
 *
 * `to` is not for a folder the agent's programs can change: unlike Node's
 * exclusive copy, `cp` follows a link put at that name.
 */
export async function cloneOrCopyFile(
  from: string,
  to: string,
): Promise<"cloned" | "copied"> {
  if (process.platform === "darwin" && (await isCloned(from, to))) {
    return "cloned";
  }
  await fs.promises.copyFile(from, to, fs.constants.COPYFILE_FICLONE);
  return "copied";
}

/** Clones a file on macOS where it can, leaving nothing at `to` where it cannot. */
async function isCloned(from: string, to: string): Promise<boolean> {
  try {
    const [original, folder] = await Promise.all([
      fs.promises.stat(from),
      fs.promises.stat(path.dirname(to)),
    ]);
    if (
      !original.isFile() ||
      original.size < LEAST_CLONED_BYTES ||
      original.dev !== folder.dev
    ) {
      return false;
    }
  } catch {
    return false;
  }
  try {
    await run("/bin/cp", ["-c", from, to]);
    // First, since nothing else can change or remove a locked file.
    await run("/usr/bin/chflags", ["nouchg,nouappnd,nohidden", to]);
    const mode = (await fs.promises.stat(to)).mode & 0o777;
    // A file's attributes can be removed only where it can be written.
    await fs.promises.chmod(to, mode | 0o200);
    await run("/usr/bin/xattr", ["-c", to]);
    await fs.promises.chmod(to, mode);
    const now = new Date();
    await fs.promises.utimes(to, now, now);
    return true;
  } catch {
    await fs.promises.rm(to, { force: true }).catch(() => undefined);
    return false;
  }
}
