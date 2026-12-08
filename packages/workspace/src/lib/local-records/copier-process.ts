import { spawn } from "node:child_process";

import { type CopierOptions, runCopier } from "./copier";
import { type CopierConnection } from "./copier-client";
import {
  channelPair,
  type CopierStart,
  FromCopierSchema,
} from "./copier-protocol";

/**
 * Runs the copier in this process over a channel in memory, for tests that
 * start a workspace as the app does with no copier program to spawn.
 */
export function copierInThisProcess(
  start: CopierStart,
  options: CopierOptions = {},
): CopierConnection {
  const pair = channelPair();
  const copier = runCopier(start, pair.copier, options);
  const exited = new Set<() => void>();
  return {
    ...pair.main,
    kill: () => {
      copier.close();
      pair.main.close();
      for (const listener of exited) {
        listener();
      }
      exited.clear();
    },
    onExit: (listener) => {
      exited.add(listener);
    },
  };
}

/**
 * Starts the copier (`copier-main.ts`) as a process: `command` and the
 * arguments before the start, which the app picks (its own binary as Node,
 * through the macOS launcher). Its output goes where this process's does.
 */
export function spawnCopier({
  args,
  command,
  env,
  start,
}: {
  args: readonly string[];
  command: string;
  env?: NodeJS.ProcessEnv;
  start: CopierStart;
}): CopierConnection {
  const child = spawn(command, [...args, JSON.stringify(start)], {
    env: env ?? process.env,
    serialization: "json",
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    windowsHide: true,
  });
  const exited = new Set<() => void>();
  let ended = false;
  const end = () => {
    if (!ended) {
      ended = true;
      for (const listener of exited) {
        listener();
      }
    }
  };
  child.once("exit", end);
  // A copier that could not start ends as one that did.
  child.on("error", end);
  return {
    close: () => {
      child.disconnect();
    },
    kill: () => {
      child.kill("SIGKILL");
    },
    onExit: (listener) => {
      exited.add(listener);
    },
    onMessage: (listener) => {
      child.on("message", (message: unknown) => {
        const parsed = FromCopierSchema.safeParse(message);
        if (parsed.success) {
          listener(parsed.data);
        }
      });
    },
    send: (message) => {
      if (child.connected) {
        child.send(message);
      }
    },
  };
}
