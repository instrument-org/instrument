import { spawnSync } from "node:child_process";

/**
 * Whether the tree `pid` started is still up. On macOS and Linux that is its
 * process group, which `pid` leads (it was spawned detached). Windows has no
 * process groups, so there it is the leader itself, which `endTree` ends last.
 */
export function treeAlive(pid) {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Asks the tree `pid` leads to end, or with `force` ends it outright.
 *
 * On macOS and Linux that is SIGTERM to the group, which the app takes as a
 * quit, or SIGKILL. Windows has no signal another process can send that a
 * process can handle, so there it is `taskkill /T` on the tree. Without
 * `/F` it asks the tree's windows to close, but it refuses console processes
 * and every process whose children still run, the app's main process and
 * the dev server leading it among them, so the app does not quit and only
 * the forced end, which ends every process in the tree, takes it.
 */
export function endTree(pid, { force = false } = {}) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/T", ...(force ? ["/F"] : []), "/PID", String(pid)], {
      stdio: "ignore",
      windowsHide: true,
    });
    return;
  }
  try {
    process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
  } catch {
    // Already gone.
  }
}
