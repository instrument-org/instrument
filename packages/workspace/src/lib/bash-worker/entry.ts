/**
 * The bash worker: runs the just-bash interpreter, its filesystem and every
 * command that only does host work, off the workspace host's thread, which
 * every chat's turn shares. In the app it is an Electron utility process, so
 * running out of memory here ends this process and not the host; tests and
 * scripts run it as a worker thread. See `client.ts` for the half on the
 * host's thread.
 */
import { type CaptureContext } from "@instrument-org/shared";
import { STACK_FRAME_LIMIT } from "@instrument-org/shared/exceptions";
import {
  onMessagePortMessage,
  postMessagePortMessage,
  type SupportedMessagePort,
} from "@orpc/client/message-port";
import { defineCommand, latin1FromBytes } from "just-bash";
import { AsyncLocalStorage } from "node:async_hooks";
import { type MessagePort, parentPort } from "node:worker_threads";
import { pick } from "radashi";

import { type WorkspaceConfig } from "../../types";
import {
  type ChannelReply,
  type ChannelRequest,
} from "../capabilities/channel";
import { type ScriptShell } from "../capabilities/context";
import { createLocalBashEnv } from "../create-bash-env";
import { type AppCommandGate, setAppCommandGate } from "../apps/command-gate";
import { setVenvCreator, type VenvError } from "../venv";
import { setMadeFolderForwarder } from "../chat/grants";
import { setOriginalForwarder } from "../chat/turn-originals";
import { type KeptAnswer } from "../original-keeping-fs";
import { setPythonEnvironmentBuilder } from "../skill-environments";
import { setPythonBaseRefresher } from "../python-base";
import { handChat, handDeletedChats } from "../record-folders";
import { keepRecordsOnMain } from "../records/chat-records";
import { CommandRuns, withCommandRuns } from "../shell-commands/command-runs";
import { withShellOutputSink } from "../shell-commands/output-sink";
import { spillLargeOutput } from "../shell-output-spill";
import { setSubprocessTreeObserver } from "../subprocess-tree";
import { trustSystemCertificates } from "../system-certificates";
import {
  createProxyRoutes,
  installProxyDispatcher,
  type ProxyRoute,
} from "../system-proxy";
import { lookUpNativeCommandProxy } from "../native-env";
import { setWorkspaceConfig } from "../workspace-config";
import { installPlaces, type WorkspacePlaces } from "../workspace-places";
import { installProgramsWithoutSandbox } from "../native-sandbox/programs-without-sandbox";
import { installReporter } from "../reporter";
import { writeOwnWorkFile } from "../work-dir";
import { installFileChecks } from "../workspace-files";
import { followTimeZone } from "../workspace-host/main-state/time-zone";
import { setMacosForwarder } from "../permissions/macos";
import { setProtectionForwarder } from "../permissions/windows-protection";
import { setSetupTouchForwarder } from "../setup-changes";
import {
  fromWireError,
  type FromWorker,
  GRANTED_PORT_ARGUMENT,
  type ShellPortGrant,
  toWireError,
  toWireResult,
  type ToWorker,
  type WireResult,
  WORKER_CONFIG_KEYS,
  type WorkerConfig,
} from "./protocol";

/**
 * A channel the worker hears its client on and answers it on: the one to
 * whoever started it, or a port main granted it (`ShellPortGrant`).
 */
interface WorkerChannel {
  on(
    listener: (
      message: ShellPortGrant | ToWorker,
      ports: readonly SupportedMessagePort[],
    ) => void,
  ): void;
  postMessage(message: FromWorker): void;
}

// As many frames as the event the main process builds keeps.
Error.stackTraceLimit = STACK_FRAME_LIMIT;

const parent = parentPort ? threadChannel(parentPort) : utilityProcessChannel();
if (!parent) {
  throw new Error(
    "The bash worker entry must run in a worker thread or a utility process.",
  );
}
/** Whether the worker's client is in the workspace's host process, at the end of a port main grants. */
const waitsForPort = process.argv.includes(GRANTED_PORT_ARGUMENT);
/** Where the worker's client is, once known: whoever started it, or the port main granted. */
let channel: undefined | WorkerChannel = waitsForPort ? undefined : parent;
/** What the worker told its client before main granted the port to it. */
const held: FromWorker[] = [];
keepRecordsOnMain();
// What it downloads itself, such as LibreOffice. A trust list is per process.
trustSystemCertificates({ info: () => undefined, warn: console.warn });

// A worker's copy of the environment matches names by case, even on Windows,
// which spells the search path `Path`. Every reader here asks for `PATH`, and
// without it a native command's PATH would hold only the app's own folders.
if (process.platform === "win32" && process.env.PATH === undefined) {
  const spelled = Object.keys(process.env).find(
    (name) => name.toUpperCase() === "PATH",
  );
  if (spelled) {
    process.env.PATH = process.env[spelled];
    delete process.env[spelled];
  }
}

const runs = new Map<number, AbortController>();
const calls = new Map<
  number,
  { reject: (error: Error) => void; resolve: (result: WireResult) => void }
>();
const capabilityCalls = new Map<number, (reply: ChannelReply) => void>();
const chunkAcks = new Map<number, () => void>();
const venvRequests = new Map<number, (result: undefined | VenvError) => void>();
const environmentRequests = new Map<
  number,
  (
    result: Extract<ToWorker, { type: "python-environment-result" }>["result"],
  ) => void
>();
let nextCallId = 0;
let nextChunkSeq = 0;
let nextVenvRequestId = 0;
const appCommandRequests = new Map<
  number,
  (gate: AppCommandGate | undefined) => void
>();
let nextAppCommandRequestId = 0;
/** Writes waiting on the host to keep what they replace, by request. */
const keepRequests = new Map<number, (answer: KeptAnswer) => void>();
let nextKeepRequestId = 0;
/** Folders commands made, waiting on the host to grant them, by request. */
const madeFolderRequests = new Map<number, (isGranted: boolean) => void>();
let nextMadeFolderRequestId = 0;

/** The exec the calling code belongs to, for reports that name one. */
const currentExec = new AsyncLocalStorage<number>();

// Node ends a worker on an uncaught error, and this one is shared by every
// task's shell, so one stray throw would fail all of their commands at once.
// Report it the way the main process does and keep running.
process.on("uncaughtException", (error) => {
  captureException(error, { handled: false, mechanism: "uncaughtException" });
});
process.on("unhandledRejection", (reason) => {
  captureException(reason, {
    handled: false,
    mechanism: "unhandledRejection",
  });
});

// State the main thread owns: which turn a setup write belongs to, the process
// trees to end if this worker dies, and the one creator of every venv and
// skill environment.
setSetupTouchForwarder((touch) => {
  const id = currentExec.getStore();
  if (id !== undefined) {
    post({ id, touch, type: "setup-touch" });
  }
});
setOriginalForwarder(
  (original) =>
    new Promise((resolve) => {
      const requestId = nextKeepRequestId++;
      keepRequests.set(requestId, resolve);
      post({ original, requestId, type: "keep-original" });
    }),
);
setMadeFolderForwarder(async (made) => {
  const isGranted = await new Promise<boolean>((resolve) => {
    const requestId = nextMadeFolderRequestId++;
    madeFolderRequests.set(requestId, resolve);
    post({ made, requestId, type: "grant-made-folder" });
  });
  if (!isGranted) {
    throw new Error(`${made.path} was made but not opened to the chat`);
  }
});
setMacosForwarder({
  folderAnswer: (hostPath, answer) => {
    post({ answer, hostPath, type: "macos-folder-answer" });
  },
  unwatch: (id) => {
    post({ id, type: "macos-unwatch" });
  },
  watch: (id, asker, root) => {
    post({
      asker,
      exec: currentExec.getStore(),
      id,
      root,
      type: "macos-watch",
    });
  },
});
setProtectionForwarder((asker, folder, programs) => {
  post({
    asker,
    exec: currentExec.getStore(),
    folder,
    programs,
    type: "windows-protection-block",
  });
});
setSubprocessTreeObserver({
  settled: (pid) => {
    postTree({
      id: currentExec.getStore(),
      pid,
      state: "settled",
      type: "tree",
    });
  },
  started: (pid) => {
    postTree({
      id: currentExec.getStore(),
      pid,
      state: "started",
      type: "tree",
    });
  },
});
setAppCommandGate(
  (name) =>
    new Promise((resolve) => {
      const requestId = nextAppCommandRequestId++;
      appCommandRequests.set(requestId, resolve);
      post({ name, requestId, type: "app-command" });
    }),
);
setVenvCreator(
  (venv, chatId) =>
    new Promise((resolve) => {
      const requestId = nextVenvRequestId++;
      venvRequests.set(requestId, resolve);
      post({ chatId, requestId, type: "venv", venv });
    }),
);

setPythonEnvironmentBuilder(
  ({ chatId, skillDir }) =>
    new Promise((resolve) => {
      const requestId = nextVenvRequestId++;
      environmentRequests.set(requestId, resolve);
      post({ chatId, requestId, skillDir, type: "python-environment" });
    }),
);
setPythonBaseRefresher(() => {
  post({ type: "python-base-refresh" });
});
// A look at a file here says itself how it tells where the file is, so one
// that asks the process fails rather than take a synced folder for any other.
installFileChecks(naming("File check", {}));

// The builtin `curl`, where the computer has none of its own, goes through
// this thread's `fetch` (just-bash hands guarded-fetch the global one while
// private ranges are allowed), so it follows the system proxy as main's
// `fetch` does, and the computer's `curl` asks these routes for its own. The worker cannot call
// Electron, so each origin's route is asked of main, which keeps them.
const proxyRouteRequests = new Map<
  number,
  (route: ProxyRoute | undefined) => void
>();
let nextProxyRouteRequestId = 0;
installProxyDispatcher({
  routes: createProxyRoutes({
    lookUp: (origin) =>
      new Promise((resolve, reject) => {
        const requestId = nextProxyRouteRequestId++;
        proxyRouteRequests.set(requestId, (route) => {
          if (route === undefined) {
            reject(new Error("The system's proxy could not be read"));
          } else {
            resolve(route);
          }
        });
        post({ origin, requestId, type: "proxy-route" });
      }),
  }),
});
// Native programs the shell starts take the same proxy in their environment.
lookUpNativeCommandProxy();

parent.on((message, ports) => {
  if (message.type === "shell-port") {
    const [granted] = ports;
    if (granted) {
      channel = grantedChannel(granted);
      channel.on(hear);
      for (const waiting of held.splice(0)) {
        channel.postMessage(waiting);
      }
    }
    return;
  }
  onMessage(message);
});

/** A message on a granted port; only whoever started the worker grants one. */
function hear(message: ShellPortGrant | ToWorker) {
  if (message.type !== "shell-port") {
    onMessage(message);
  }
}

function onMessage(message: ToWorker) {
  switch (message.type) {
    case "abort": {
      runs.get(message.id)?.abort();
      return;
    }
    case "call-error": {
      calls.get(message.callId)?.reject(fromWireError(message.error));
      calls.delete(message.callId);
      return;
    }
    case "call-result": {
      calls.get(message.callId)?.resolve(message.result);
      calls.delete(message.callId);
      return;
    }
    case "ping": {
      post({ type: "pong" });
      return;
    }
    case "shutdown": {
      process.exit(0);
      return;
    }
    case "chunk-ack": {
      chunkAcks.get(message.seq)?.();
      chunkAcks.delete(message.seq);
      return;
    }
    case "exec": {
      void runExec(message);
      return;
    }
    case "capability-reply": {
      capabilityCalls.get(message.callId)?.(message.reply);
      capabilityCalls.delete(message.callId);
      return;
    }
    case "keep-original-done": {
      keepRequests.get(message.requestId)?.(message.answer);
      keepRequests.delete(message.requestId);
      return;
    }
    case "made-folder-done": {
      madeFolderRequests.get(message.requestId)?.(message.isGranted);
      madeFolderRequests.delete(message.requestId);
      return;
    }
    case "app-command-result": {
      appCommandRequests.get(message.requestId)?.(message.gate);
      appCommandRequests.delete(message.requestId);
      return;
    }
    case "proxy-route-result": {
      proxyRouteRequests.get(message.requestId)?.(message.route);
      proxyRouteRequests.delete(message.requestId);
      return;
    }
    case "venv-result": {
      venvRequests.get(message.requestId)?.(message.result);
      venvRequests.delete(message.requestId);
      return;
    }
    case "python-environment-result": {
      environmentRequests.get(message.requestId)?.(message.result);
      environmentRequests.delete(message.requestId);
      return;
    }
  }
}

/** The channel of a worker thread, which gets a granted port as its message's `port`. */
function threadChannel(port: MessagePort): WorkerChannel {
  return {
    on: (listener) => {
      port.on("message", (message: ShellPortGrant | ToWorker) => {
        const granted =
          message.type === "shell-port" ? message.port : undefined;
        listener(message, granted ? [granted] : []);
      });
    },
    postMessage: (message) => {
      port.postMessage(message);
    },
  };
}

/** The channel of a port main granted: Electron's `MessagePortMain` here, or Node's in a thread. */
function grantedChannel(port: SupportedMessagePort): WorkerChannel {
  return {
    on: (listener) => {
      onMessagePortMessage(port, (message: ToWorker) => {
        listener(message, []);
      });
      // Both kinds of port hold their messages until started.
      if (isStartable(port)) {
        port.start();
      }
    },
    postMessage: (message) => {
      postMessagePortMessage(port, message);
    },
  };
}

function isStartable(
  port: SupportedMessagePort,
): port is SupportedMessagePort & { start(): void } {
  return "start" in port && typeof port.start === "function";
}

/**
 * The channel to main where this is an Electron utility process. Such a process
 * runs Electron's helper program, whose path is not one the shell's `node`,
 * its sandbox or the folder rules know, so it takes the app's own, which main
 * passes as the one argument.
 */
function utilityProcessChannel(): undefined | WorkerChannel {
  if (!("parentPort" in process) || !process.parentPort) {
    return undefined;
  }
  const appPath = process.argv[2];
  if (!appPath) {
    throw new Error("The bash worker was not given the app's program path.");
  }
  process.execPath = appPath;
  // A logout, a stop of the app's process group and Ctrl-C in a terminal
  // signal every process at once. Main ends this one when its quit gets
  // there, and Chromium does if main is gone.
  for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => undefined);
  }
  // Electron's; its type is in electron.d.ts, which this package does not load.
  const electronPort = process.parentPort as {
    on(
      event: "message",
      listener: (event: {
        data: ShellPortGrant | ToWorker;
        ports?: SupportedMessagePort[];
      }) => void,
    ): void;
    postMessage(message: FromWorker): void;
  };
  return {
    on: (listener) => {
      electronPort.on("message", ({ data, ports }) => {
        listener(data, ports ?? []);
      });
    },
    postMessage: (message: FromWorker) => {
      electronPort.postMessage(message);
    },
  };
}

function captureException(error: unknown, context?: CaptureContext) {
  post({ context, error: toWireError(error), type: "capture-exception" });
}

function post(message: FromWorker) {
  if (channel) {
    channel.postMessage(message);
  } else {
    held.push(message);
  }
}

/**
 * Tells the client of a process tree started or settled, and main too
 * where the client is in the host: main forked this process, so it hears
 * the tree even once the host has died, and ends it then.
 */
function postTree(message: Extract<FromWorker, { type: "tree" }>) {
  post(message);
  if (waitsForPort) {
    parent?.postMessage(message);
  }
}

async function runExec({
  bashEnv,
  command,
  config,
  execOptions,
  id,
  chat,
  deletedChats,
  path: searchPath,
  projects,
  spillTo,
  stream,
  timeZone,
}: Extract<ToWorker, { type: "exec" }>) {
  const controller = new AbortController();
  runs.set(id, controller);
  // Sent as each new row appears, so a command that moves to the background
  // reports what it started before it finishes.
  const commandRuns: CommandRuns = new CommandRuns(() => {
    post({ id, rows: commandRuns.rows(), type: "ran" });
  });
  // One config per process on main, so the latest snapshot is the only one.
  // Its places go in after it, so that a read of one not sent throws.
  setWorkspaceConfig(workerConfig(config));
  installPlaces(workerPlaces(config));
  installProgramsWithoutSandbox({
    programsWithoutSandbox: () => config.programsWithoutSandbox,
  });
  // What the commands run here report goes to the client, as the config's
  // `captureException` does.
  installReporter(captureException);
  // A worker's environment is a copy of main's, whose PATH is the one the
  // app was launched with, so the PATH programs run with comes with each
  // command.
  if (searchPath !== undefined) {
    process.env.PATH = searchPath;
  }
  followTimeZone(timeZone);
  // Main keeps the folder index current as it makes and trashes chats, so
  // the chat comes resolved with the command rather than read here, where a
  // copy of the index would miss a chat made since.
  if (chat) {
    handChat(chat);
  }
  handDeletedChats(deletedChats);
  try {
    const bash = await createLocalBashEnv({
      ...bashEnv,
      projects,
      answerScript: (request, signal, from) =>
        answerOnMain({ from, id, request, signal }),
      standIn: (name) => standIn(id, name),
    });
    const run = () =>
      withCommandRuns(commandRuns, () =>
        bash.exec(command, { ...execOptions, signal: controller.signal }),
      );
    const result = await currentExec.run(id, () =>
      stream ? withShellOutputSink((text) => sendChunk(id, text), run) : run(),
    );
    const sent =
      spillTo === undefined
        ? result
        : await spillLargeOutput(result, (output) =>
            writeOwnWorkFile(spillTo, output),
          );
    post({ id, rows: commandRuns.rows(), type: "ran" });
    post({ id, result: toWireResult(sent), type: "result" });
  } catch (error) {
    post({ id, rows: commandRuns.rows(), type: "ran" });
    post({ error: toWireError(error), id, type: "error" });
  } finally {
    runs.delete(id);
  }
}

/** Resolves once main has delivered the chunk, so output waits on the sink. */
function sendChunk(id: number, text: string) {
  return new Promise<void>((resolve) => {
    const seq = nextChunkSeq++;
    chunkAcks.set(seq, resolve);
    post({ id, seq, text, type: "chunk" });
  });
}

/**
 * What a script's `instrument` asks, answered on the main thread. An abort
 * of the command's signal stops the call there, as it does a proxied command.
 */
function answerOnMain({
  from,
  id,
  request,
  signal,
}: {
  from: ScriptShell | undefined;
  id: number;
  request: ChannelRequest;
  signal: AbortSignal | undefined;
}) {
  return new Promise<ChannelReply>((resolve) => {
    const callId = nextCallId++;
    const onAbort = () => {
      post({ callId, type: "call-abort" });
    };
    capabilityCalls.set(callId, (reply) => {
      signal?.removeEventListener("abort", onAbort);
      resolve(reply);
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    post({
      callId,
      ...(from === undefined ? {} : { from }),
      id,
      request,
      type: "capability",
    });
  });
}

/** A command that runs on the main thread, with this call's argv, cwd, env and stdin. */
function standIn(id: number, name: string) {
  return defineCommand(
    name,
    (args, ctx) =>
      new Promise((resolve, reject) => {
        const callId = nextCallId++;
        const onAbort = () => {
          post({ callId, type: "call-abort" });
        };
        const settle = () => {
          ctx.signal?.removeEventListener("abort", onAbort);
        };
        calls.set(callId, {
          reject: (error) => {
            settle();
            reject(error);
          },
          resolve: (result) => {
            settle();
            resolve(result);
          },
        });
        ctx.signal?.addEventListener("abort", onAbort, { once: true });
        post({
          args,
          callId,
          cwd: ctx.cwd,
          env: Object.fromEntries(ctx.env),
          id,
          name,
          stdin: latin1FromBytes(ctx.stdin),
          type: "call",
        });
      }),
  );
}

function workerConfig(data: WorkerConfig): WorkspaceConfig {
  const available: Partial<WorkspaceConfig> = {
    ...pick(data, WORKER_CONFIG_KEYS),
    captureException,
  };
  // `as`, because this is not a whole config: every other key is a function
  // or live object on the main thread, reached only by the commands proxied
  // there.
  return naming("Workspace config", available) as WorkspaceConfig;
}

function workerPlaces(data: WorkerConfig): WorkspacePlaces {
  // `as`, because these are not all the places: the device's id, the
  // database's file and the rest are for code on the main thread.
  return naming(
    "Workspace place",
    pick(data, WORKER_CONFIG_KEYS),
  ) as WorkspacePlaces;
}

/**
 * `available`, where a read of a key the worker is not sent throws and names
 * it (as a `what`) instead of returning undefined into code that assumes it
 * is set. `then` reads as absent so the value is not mistaken for a promise,
 * and a key the worker is sent reads as absent when it was, since an optional
 * one left unset never arrives.
 */
function naming<T extends object>(what: string, available: T): T {
  const sent = new Set<string>(WORKER_CONFIG_KEYS);
  return new Proxy(available, {
    get(target, key): unknown {
      if (
        typeof key === "symbol" ||
        key === "then" ||
        key in target ||
        sent.has(key)
      ) {
        return Reflect.get(target, key);
      }
      throw new Error(`${what} "${key}" is not available in the bash worker.`);
    },
  });
}
