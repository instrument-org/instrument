import {
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
  type ToWorker,
} from "@instrument-org/workspace/workspace-host-main";
import {
  app,
  type MessagePortMain,
  type UtilityProcess,
  utilityProcess,
} from "electron";
import ms from "ms";
import path from "node:path";

import { threadPoolEnv } from "@/electron-main/thread-pool";
import { logger } from "./electron-logger";

/** Names the process in Activity Monitor, `app.getAppMetrics()` and `child-process-gone`. */
const SERVICE_NAME = "Instrument Shell";

/** How long a shell told to stop (`stopShell`) has to exit before it is killed. */
const SHELL_STOP_WAIT_MS = ms("2 seconds");

/** The worker's entry, one of the workspace's programs (`electron.vite.config.ts`). */
function bashWorkerPath(): string {
  return path.join(app.getAppPath(), "out", "workspace", "bash-worker.js");
}

/** A process tree a shell reports, as it reports it. */
type ShellTree = Pick<Extract<FromWorker, { type: "tree" }>, "pid" | "state">;

/**
 * Starts the agent's shell (`@instrument-org/workspace/bash-worker`) for the
 * workspace's host process, whose client it is, in an Electron utility
 * process: memory it runs out of ends that process and not the app. The
 * shell waits for its port (`GRANTED_PORT_ARGUMENT`) and is granted `port`
 * once started. A process the system refuses to start fails here, since a
 * thread of this process would be out of the host's reach. Each process
 * tree the shell starts or settles goes to `tree`, told by the shell itself
 * so it arrives even after the host has died, and its exit code goes to
 * `exited`.
 */
export function startShellForHost({
  exited,
  port,
  tree,
}: {
  exited: (code: number) => void;
  port: MessagePortMain;
  tree: (tree: ShellTree) => void;
}): Promise<UtilityProcess> {
  const child = utilityProcess.fork(
    bashWorkerPath(),
    [process.execPath, GRANTED_PORT_ARGUMENT],
    // A utility process takes no stdin. Never `disclaim`: what the agent
    // reaches is reached through what macOS granted this app.
    {
      env: threadPoolEnv("shell"),
      serviceName: SERVICE_NAME,
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  return new Promise((resolve, reject) => {
    let spawned = false;
    child.once("spawn", () => {
      spawned = true;
      logger.info(`Shell process ${String(child.pid)} started for the host`);
      child.postMessage({ type: "shell-port" } satisfies ShellPortGrant, [
        port,
      ]);
      resolve(child);
    });
    child.on("error", (type, location) => {
      logger.error(
        `Shell process ${String(child.pid)}: ${type} at ${location}`,
      );
    });
    // `as`: what the shell sends is `FromWorker` by its own `post`.
    child.on("message", (message: unknown) => {
      const told = message as FromWorker;
      if (told.type === "tree") {
        tree({ pid: told.pid, state: told.state });
      }
    });
    child.once("exit", (code) => {
      if (spawned) {
        exited(code);
        return;
      }
      port.close();
      reject(
        new Error(`The shell's process could not be started (code ${code})`),
      );
    });
  });
}

/**
 * Stops a shell `startShellForHost` started, as the app's quit does (its
 * exit handlers run), killing it where it has not exited within
 * `SHELL_STOP_WAIT_MS`. Settles once it has exited.
 */
export function stopShell(child: UtilityProcess): Promise<void> {
  const { pid } = child;
  if (pid === undefined) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // It exited as the deadline passed.
      }
    }, SHELL_STOP_WAIT_MS);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.postMessage({ type: "shutdown" } satisfies ToWorker);
  });
}
