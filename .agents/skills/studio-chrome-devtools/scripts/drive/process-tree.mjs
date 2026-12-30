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
 * process can handle. There the ask is a plain `taskkill` on the app's main
 * Electron process, the one listening on the instance's debug `port`, which
 * quits the app the way closing its last window does; the dev server leading
 * the tree exits after it. `taskkill /T` without `/F` would not do: it refuses
 * every process whose children still run, the app's main process and the dev
 * server among them. The forced end is `taskkill /T /F`, which ends every
 * process in the tree.
 */
export function endTree(pid, { force = false, port } = {}) {
  if (process.platform === "win32") {
    const target = force ? pid : port && listeningPid(netstat(), port);
    if (target) {
      spawnSync("taskkill", [...(force ? ["/T", "/F"] : []), "/PID", String(target)], {
        stdio: "ignore",
        windowsHide: true,
      });
    }
    return;
  }
  try {
    process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
  } catch {
    // Already gone.
  }
}

function netstat() {
  return spawnSync("netstat", ["-ano"], { encoding: "utf8", windowsHide: true }).stdout ?? "";
}

/**
 * The pid listening on TCP `port`, from Windows' `netstat -ano` output. A
 * listening row is told by its foreign address, which is all zeros, rather
 * than by its state, whose name the system's language translates.
 */
export function listeningPid(netstatOutput, port) {
  for (const line of netstatOutput.split(/\r?\n/)) {
    const [protocol, local, foreign, ...rest] = line.trim().split(/\s+/);
    if (
      protocol === "TCP" &&
      local.endsWith(`:${port}`) &&
      /^(?:0\.0\.0\.0|\[::\]):0$/.test(foreign)
    ) {
      const pid = Number(rest.at(-1));
      if (pid > 0) {
        return pid;
      }
    }
  }
  return undefined;
}
