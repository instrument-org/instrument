import { type BashWorker } from "@instrument-org/workspace/electron";
import { app, utilityProcess } from "electron";
import path from "node:path";
import { Worker } from "node:worker_threads";

import { logger } from "./electron-logger";

/** Names the process in Activity Monitor, `app.getAppMetrics()` and `child-process-gone`. */
const SERVICE_NAME = "Instrument Shell";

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
    // The shell takes no notice of the signal `kill` sends, except on Windows,
    // where it ends the process outright.
    terminate: () => {
      if (child.pid === undefined || process.platform === "win32") {
        child.kill();
        return;
      }
      try {
        process.kill(child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    },
    unref: () => undefined,
  };
}
