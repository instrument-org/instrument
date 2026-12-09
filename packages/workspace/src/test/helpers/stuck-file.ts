import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { setImmediate } from "node:timers/promises";

/**
 * Puts a file at `file` whose read never returns until `release`, as one a
 * stuck sync engine keeps in the cloud: a named pipe, which a read opens and
 * then waits on in the kernel, holding its thread, until a writer comes.
 * `release` opens the writer and closes it, so a read under way ends with
 * nothing read and its thread is let go; it is safe to call with no read
 * under way, and more than once. A read that opens the pipe after `release`
 * waits again, so a test that ends a read it started calls `releaseRead`,
 * which waits for the read to open the pipe first: a busy thread pool can
 * leave that open queued long after the read began. Not on Windows, which
 * has no named pipes in the file system.
 */
export function stuckFile(file: string): {
  release: () => void;
  releaseRead: () => Promise<void>;
} {
  fs.rmSync(file, { force: true });
  execFileSync("mkfifo", [file]);
  // Non-blocking, so it fails at once rather than waiting when no read has
  // the pipe open.
  const tryRelease = () => {
    try {
      fs.closeSync(
        fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK),
      );
      return true;
    } catch {
      // No reader: nothing waits on the pipe.
      return false;
    }
  };
  return {
    release: () => {
      tryRelease();
    },
    releaseRead: async () => {
      while (!tryRelease()) {
        await setImmediate();
      }
    },
  };
}
