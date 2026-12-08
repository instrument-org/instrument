import { execFileSync } from "node:child_process";
import fs from "node:fs";

/**
 * Puts a file at `file` whose read never returns until `release`, as one a
 * stuck sync engine keeps in the cloud: a named pipe, which a read opens and
 * then waits on in the kernel, holding its thread, until a writer comes.
 * `release` opens the writer and closes it, so a read under way ends with
 * nothing read and its thread is let go; it is safe to call with no read
 * under way, and more than once. Not on Windows, which has no named pipes
 * in the file system.
 */
export function stuckFile(file: string): { release: () => void } {
  fs.rmSync(file, { force: true });
  execFileSync("mkfifo", [file]);
  return {
    release: () => {
      try {
        // Non-blocking, so it fails at once rather than waiting when no
        // read has the pipe open.
        fs.closeSync(
          fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK),
        );
      } catch {
        // No reader: nothing waits on the pipe.
      }
    },
  };
}
