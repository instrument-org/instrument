import { spawn } from "node:child_process";

import { type CopierOptions, runCopier } from "./copier";
import { type CopierConnection, type CopierExit } from "./copier-client";
import {
  channelPair,
  type CopierStart,
  FromCopierSchema,
} from "./copier-protocol";

/** How much of the end of a copier's stderr comes with its exit. */
const STDERR_TAIL_CHARS = 4096;
/** How long after a copier exits its stderr is read before the exit is told. */
const STDERR_DRAIN_MS = 200;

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
 * through the macOS launcher). Its output goes where this process's does,
 * and the end of what it wrote to stderr comes with its exit.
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
    stdio: ["ignore", "inherit", "pipe", "ipc"],
    windowsHide: true,
  });
  let stderr = "";
  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    process.stderr.write(chunk);
    stderr = (stderr + chunk).slice(-STDERR_TAIL_CHARS);
  });
  const exited = new Set<(exit: CopierExit) => void>();
  let ended = false;
  const end = (exit: Omit<CopierExit, "stderr">) => {
    if (!ended) {
      ended = true;
      for (const listener of exited) {
        listener({ ...exit, stderr });
      }
    }
  };
  child.once("exit", (code, signal) => {
    // What it wrote last may still be in the pipe; a process of its own that
    // kept the pipe open does not hold up the end.
    const timer = setTimeout(() => {
      end({ code, signal });
    }, STDERR_DRAIN_MS);
    const drained = () => {
      clearTimeout(timer);
      end({ code, signal });
    };
    if (!child.stderr || child.stderr.readableEnded) {
      drained();
    } else {
      child.stderr.once("end", drained);
    }
  });
  // A copier that could not start ends as one that did.
  child.on("error", (error) => {
    end({ code: null, error, signal: null });
  });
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
