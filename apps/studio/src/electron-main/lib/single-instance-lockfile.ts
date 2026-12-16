// On Windows, Chromium's single-instance lock is a file, `lockfile`, in
// userData: the running instance creates it over whatever is there
// (CREATE_ALWAYS) and holds it open with delete-on-close and no delete
// sharing. A leftover lockfile with the read-only, hidden or system attribute
// can't be created over, so every launch loses the lock with "Access is
// denied" and exits before its first window. Deleting one first is safe: a
// running instance's open handle refuses the delete, and its lock stands.
import fs from "node:fs";
import path from "node:path";

import { getMainLogFilePath } from "./electron-logger";

/** What `clearLeftoverLockfile` found: no file, a leftover it removed, or a file it could not remove (the error code). */
export type LeftoverLockfile = "cleared" | "none" | { kept: string };

export function clearLeftoverLockfile(
  userDataDir: string,
  platform: NodeJS.Platform = process.platform,
): LeftoverLockfile {
  if (platform !== "win32") {
    return "none";
  }
  const file = path.join(userDataDir, "lockfile");
  try {
    // A read-only file refuses the delete until the attribute is cleared.
    if (!(fs.statSync(file).mode & 0o200)) {
      fs.chmodSync(file, 0o666);
    }
    fs.rmSync(file);
    return "cleared";
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? String(error);
    return code === "ENOENT" ? "none" : { kept: code };
  }
}

/**
 * Note in main.log that this launch lost the single-instance lock and is
 * exiting. Written synchronously, since the exit that follows drops the
 * logger's queued lines.
 */
export function noteLostLock(lockfile: LeftoverLockfile) {
  const state =
    lockfile === "none"
      ? "no lockfile"
      : lockfile === "cleared"
        ? "a leftover lockfile was cleared"
        : `lockfile kept (${lockfile.kept})`;
  try {
    // oxlint-disable-next-line studio/no-sync-content-read, studio/no-sync-write -- main.log is in userData on local disk, and the exit that follows would drop an async write
    fs.appendFileSync(
      getMainLogFilePath(),
      `[${new Date().toISOString()}] [info] Single-instance lock held elsewhere, so this launch exits; ${state}\n`,
    );
  } catch {
    // The exit goes ahead without the line.
  }
}
