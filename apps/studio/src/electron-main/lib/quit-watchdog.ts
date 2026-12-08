import { spawn } from "node:child_process";

/**
 * Ends this process `ms` from now, from a process of its own. A quit's own
 * deadline is a timer on the main thread, so a main thread stuck in a loop or
 * a native call never reaches it, and the app stays running with no window.
 *
 * It is a process rather than a thread because exiting stops this process's
 * threads first and then waits for every file read under way to end: a read
 * of a file a cloud service keeps by name only can wait in the kernel until
 * the service downloads it, which a stuck service never does, so the exit
 * never ends and a thread watchdog is already gone
 * (docs/findings/icloud-backlog-freezes-the-app.md).
 *
 * The watcher leaves as soon as this process has gone, so a quit that
 * finishes in time leaves nothing behind and never kills another process
 * given the same id later.
 */
export function armQuitWatchdog(ms: number): void {
  const watcher = spawn(
    process.execPath,
    [
      "-e",
      `const pid = ${process.pid};
       const deadline = Date.now() + ${ms};
       const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
       setInterval(() => {
         if (!alive()) { process.exit(0); }
         if (Date.now() >= deadline) { try { process.kill(pid, "SIGKILL"); } catch {} process.exit(0); }
       }, 200);`,
    ],
    {
      detached: true,
      // Electron's binary runs the script as Node only with this set.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: "ignore",
      windowsHide: true,
    },
  );
  watcher.unref();
}
