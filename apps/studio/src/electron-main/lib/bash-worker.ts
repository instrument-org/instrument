import {
  type BashWorker,
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
  type ToWorker,
} from "@instrument-org/workspace/electron";
import {
  app,
  type MessagePortMain,
  type UtilityProcess,
  utilityProcess,
} from "electron";
import ms from "ms";
import path from "node:path";
import { Worker } from "node:worker_threads";

import { logger } from "./electron-logger";

/** Names the process in Activity Monitor, `app.getAppMetrics()` and `child-process-gone`. */
const SERVICE_NAME = "Instrument Shell";

/** How long a shell told to stop (`stopShell`) has to exit before it is killed. */
const SHELL_STOP_WAIT_MS = ms("2 seconds");

/** Whether the system refused to start the process, so this run uses a thread. */
let refused = false;

/** The worker's entry, built beside the main process's own (`electron.vite.config.ts`). */
function bashWorkerPath(): string {
  return path.join(app.getAppPath(), "out", "main", "bash-worker.js");
}

/**
 * Starts the agent's shell (`@instrument-org/workspace/bash-worker`) in an
 * Electron utility process: memory it runs out of ends that process and not
 * the app. Where the system will not start the process at all, the shell runs
 * in a thread of this one for the rest of the run, so the agent still has one.
 */
export function startBashWorker({ name }: { name: string }): BashWorker {
  if (refused) {
    return new Worker(bashWorkerPath(), { name });
  }
  const child = utilityProcess.fork(bashWorkerPath(), [process.execPath], {
    serviceName: SERVICE_NAME,
    // A utility process takes no stdin. Never `disclaim`: what the agent
    // reaches is reached through what macOS granted this app.
    stdio: ["ignore", "inherit", "inherit"],
  });
  let spawned = false;
  child.once("spawn", () => {
    spawned = true;
    logger.info(`Shell process ${String(child.pid)} started`);
  });
  // V8's word on a fatal error, ahead of the exit; unheard, it would throw here.
  child.on("error", (type, location) => {
    logger.error(`Shell process ${String(child.pid)}: ${type} at ${location}`);
  });
  child.once("exit", (code) => {
    if (!spawned) {
      refused = true;
      logger.warn(
        `Shell process could not be started (code ${code}); using a thread`,
      );
    }
  });
  // `as`, twice: an emitter's listener takes whatever arrives, and what the
  // worker sends is `FromWorker` by its own `post`.
  const heard = {
    // An error is always followed by the exit, which is what is acted on.
    error: () => undefined,
    exit: (listener) => child.on("exit", listener as (code: number) => void),
    message: (listener) =>
      child.on("message", listener as (message: unknown) => void),
  } satisfies Record<string, (listener: (value: never) => void) => unknown>;
  return {
    on: (
      event: "error" | "exit" | "message",
      listener: (value: never) => void,
    ) => heard[event](listener),
    postMessage: (message) => {
      child.postMessage(message);
    },
    // A utility process never keeps the app from quitting.
    ref: () => undefined,
    unref: () => undefined,
  };
}

/** A process tree a shell reports, as it reports it. */
type ShellTree = Pick<Extract<FromWorker, { type: "tree" }>, "pid" | "state">;

/**
 * Starts a shell whose client is in the workspace's host process: as
 * `startBashWorker` starts one, except that the shell waits for its port
 * (`GRANTED_PORT_ARGUMENT`) and is granted `port` once started, and that a
 * process the system refuses to start fails here, since a thread of this
 * process would be out of the host's reach. Each process tree the shell
 * starts or settles goes to `tree`, told by the shell itself so it arrives
 * even after the host has died, and its exit code goes to `exited`.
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
    { serviceName: SERVICE_NAME, stdio: ["ignore", "inherit", "inherit"] },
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
