import {
  onMessagePortMessage,
  postMessagePortMessage,
  type SupportedMessagePort,
} from "@orpc/client/message-port";
import { EventEmitter } from "node:events";

import {
  type BashWorker,
  type BashWorkerFactory,
  setBashWorkerFactory,
} from "../bash-worker/client";
import { type FromWorker, type ToWorker } from "../bash-worker/protocol";
import { hostStart } from "./host-start";
import { type MainClient } from "./main-contract";

/** The start waiting for the port main grants for the shell it started. */
let waitingForPort: ((port: SupportedMessagePort) => void) | undefined;
/** The last start asked of main, which the next waits for. */
let lastStart: Promise<unknown> = Promise.resolve();

/**
 * Takes a port main granted to one of the agent's shell processes, which
 * main forked: the host's shell client speaks to it there. A port no start
 * waits for is closed.
 */
export function acceptShellPort(port: SupportedMessagePort): void {
  const take = waitingForPort;
  waitingForPort = undefined;
  if (take) {
    take(port);
    return;
  }
  process.stderr.write(
    `Workspace host ${process.pid}: closed a shell port no start waited for\n`,
  );
  closePort(port);
}

/** Runs the workspace's shell in processes main starts for this run of the host (`ShellService`). */
export function setShellsFromMain(main: Pick<MainClient, "shell">): void {
  const run = hostStart()?.run;
  if (run === undefined) {
    throw new Error("The shell's processes are started only for a host run");
  }
  setBashWorkerFactory(shellsFromMain(main, run));
}

/**
 * A factory of shells main starts for run `run`: each worker it makes asks
 * main to start a shell's process, holds what it is sent until main grants
 * the port to it, and reports the process's exit as main says it.
 */
export function shellsFromMain(
  main: Pick<MainClient, "shell">,
  run: number,
): BashWorkerFactory {
  return () => shellFromMain(main, run);
}

function shellFromMain(
  main: Pick<MainClient, "shell">,
  run: number,
): BashWorker {
  const events = new EventEmitter();
  const held: ToWorker[] = [];
  let port: SupportedMessagePort | undefined;
  let pid: number | undefined;
  let ended = false;
  let isTerminated = false;
  const end = (event: "error" | "exit", value: Error | number) => {
    if (ended) {
      return;
    }
    ended = true;
    events.emit(event, value);
    if (port) {
      closePort(port);
    }
  };
  startShell(main, run).then(
    ({ pid: startedPid, port: granted }) => {
      pid = startedPid;
      port = granted;
      onMessagePortMessage(granted, (message: FromWorker) => {
        events.emit("message", message);
      });
      startPort(granted);
      for (const message of held.splice(0)) {
        postMessagePortMessage(granted, message);
      }
      if (isTerminated) {
        kill(startedPid);
      }
      // Main forked it, so main hears its exit, and fails this only where
      // the link to main has gone, with the shell out of reach too.
      main.shell.exited({ pid: startedPid }).then(
        ({ code }) => {
          end("exit", code);
        },
        () => {
          end("exit", 1);
        },
      );
    },
    (error: unknown) => {
      end("error", error instanceof Error ? error : new Error(String(error)));
    },
  );
  return {
    on: (
      event: "error" | "exit" | "message",
      listener: (value: never) => void,
    ) =>
      // `as`: the emitter gives each listener what this worker emits for
      // its event, which the client's overloads type.
      events.on(event, listener as (value: unknown) => void),
    postMessage: (message) => {
      if (ended) {
        return;
      }
      if (port) {
        postMessagePortMessage(port, message);
      } else {
        held.push(message);
      }
    },
    // The host's process lives as long as main keeps it, whatever runs here.
    ref: () => undefined,
    // By its pid, as a stuck shell reads nothing it is sent. Main hears it
    // exit as it hears any other.
    terminate: () => {
      isTerminated = true;
      if (pid !== undefined && !ended) {
        kill(pid);
      }
    },
    unref: () => undefined,
  };
}

/**
 * Asks main to start a shell for run `run`, then waits for the port main
 * grants for it. One start at a time, so each granted port is the one the
 * waiting start asked for: main grants before it answers, and grants
 * nothing for a start that fails.
 */
function startShell(
  main: Pick<MainClient, "shell">,
  run: number,
): Promise<{ pid: number; port: SupportedMessagePort }> {
  const started = lastStart.then(async () => {
    const granted = new Promise<SupportedMessagePort>((resolve) => {
      waitingForPort = resolve;
    });
    try {
      const { pid } = await main.shell.start({ run });
      return { pid, port: await granted };
    } catch (error) {
      waitingForPort = undefined;
      throw error;
    }
  });
  lastStart = started.catch(() => undefined);
  return started;
}

/** Ends a process at once, however stuck: a shell takes no notice of SIGTERM. */
function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

/** Electron's `MessagePortMain` and Node's `MessagePort` hold their messages until started. */
function startPort(port: SupportedMessagePort): void {
  if (has(port, "start")) {
    port.start();
  }
}

function closePort(port: SupportedMessagePort): void {
  if (has(port, "close")) {
    port.close();
  }
}

/** Whether `port` has a method `name`: Electron's and Node's ports have `start` and `close`. */
function has<N extends "close" | "start">(
  port: SupportedMessagePort,
  name: N,
): port is SupportedMessagePort & Record<N, () => void> {
  return name in port && typeof Reflect.get(port, name) === "function";
}
