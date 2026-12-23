import fs from "node:fs";

/**
 * Ends the host's process where main is gone, as main's quit watchdog ends
 * a stuck main (`quit-watchdog.ts` in Studio): `why` written to stderr, the
 * exit handlers run, then a SIGKILL of its own. `process.exit` waits, after
 * its handlers, for every file read under way, and a read of a file iCloud
 * evicted can wait in the kernel for good
 * (docs/findings/icloud-backlog-freezes-the-app.md), which would leave the
 * host running with `workspace.db` open into the next launch. Nobody is left
 * to read the exit code.
 */
export function endAtOnce(why: string): void {
  try {
    fs.writeSync(2, `Workspace host ${process.pid}: ${why}\n`);
  } catch {
    // Main read stderr, and it is gone.
  }
  process.emit("exit", 0);
  process.kill(process.pid, "SIGKILL");
}
