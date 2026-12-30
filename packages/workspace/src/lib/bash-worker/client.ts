import { ForwardedException } from "@instrument-org/shared/exceptions";
import { type ExecOptions } from "just-bash";
import { AsyncLocalStorage } from "node:async_hooks";
import { omit, pick } from "radashi";

import { browserThrough } from "../capabilities/browser";
import { answerChannel, type ChannelAnswer } from "../capabilities/channel";
import { type BashEnvOptions, type BashRunner } from "../create-bash-env";
import { shellProjects } from "../chat/folder-reach";
import { chatRules } from "../permissions/chat-rules";
import { roleLayout } from "../session-layout";
import { appCommandGate, type AskAppCommandGate } from "../apps/command-gate";
import { ensureVenv } from "../venv";
import { grantMadeFolder } from "../chat/grants";
import { keepOriginal } from "../chat/turn-originals";
import { type KeptAnswer } from "../original-keeping-fs";
import { ensurePythonEnvironmentHere } from "../skill-environments";
import { programSearchPath } from "../program-search-path";
import { refreshPythonBaseIfDue } from "../python-base";
import {
  type CommandRuns,
  currentCommandRuns,
} from "../shell-commands/command-runs";
import {
  currentShellOutputSink,
  type ShellOutputSink,
} from "../shell-commands/output-sink";
import {
  currentSubprocessTreeListener,
  type SubprocessTreeObserver,
  terminateSubprocessTree,
} from "../subprocess-tree";
import { programsWithoutSandbox } from "../native-sandbox/programs-without-sandbox";
import { workspacePlaces } from "../workspace-places";
import { report } from "../reporter";
import {
  noteMacosFolderAnswer,
  watchForMacosAsking,
} from "../permissions/macos";
import { raiseProtectionCard } from "../permissions/windows-protection";
import { recordSetupTouch } from "../setup-changes";
import { installedRouteAnswer } from "../system-proxy";
import { timeZoneStateOf } from "../workspace-host/main-state/time-zone";
import {
  fromWireError,
  type FromWorker,
  toWireError,
  toWireResult,
  type ToWorker,
  type WireResult,
  WORKER_CONFIG_KEYS,
} from "./protocol";
import { chatDir, deletedChats, resolveChat } from "../record-folders";

/**
 * A started worker, as this half uses it: a `node:worker_threads` Worker is
 * one, and so is Studio's adapter over an Electron utility process.
 */
export interface BashWorker {
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "exit", listener: (code: number) => void): unknown;
  on(event: "message", listener: (message: FromWorker) => void): unknown;
  postMessage(message: ToWorker): void;
  ref(): void;
  /** Ends it at once, however stuck it is. */
  terminate(): unknown;
  unref(): void;
}

/**
 * Starts the worker. The host supplies it because only the host knows where
 * the worker's code is and what to run it in: Studio runs its built entry in
 * a process of its own, and tests and scripts run it from source, through
 * tsx, in a thread.
 */
export type BashWorkerFactory = (options: { name: string }) => BashWorker;

interface PendingExec {
  /** Proxied calls in flight, by call id. */
  calls: Map<number, AbortController>;
  /** Where the bash call keeps what the worker reports answered each command. */
  commandRuns?: CommandRuns;
  /**
   * Runs a callback in the async context `exec` was called in, so a proxied
   * command sees the turn and output sink it would have seen on this thread.
   */
  inContext: <R>(callback: () => R) => R;
  /** Answers what a script's `instrument` asks, for the bash call the exec is. */
  answerScript: ChannelAnswer;
  /** Whether a program the exec starts may run yet. */
  askAppCommandGate: AskAppCommandGate;
  /** The main-thread shell proxied commands run in, built on first use. */
  mainBash?: Promise<BashRunner>;
  mainBashFactory: () => Promise<BashRunner>;
  reject: (error: Error) => void;
  resolve: (result: WireResult) => void;
  signal?: AbortSignal;
  sink?: ShellOutputSink;
  /** Chunks delivered to the sink so far, in order. Never rejects. */
  sinkDone: Promise<void>;
  /** Told the pid of each process tree the worker starts for this exec. */
  trees?: SubprocessTreeObserver;
}

/**
 * One started worker and everything owed to it. A replacement gets its own, so
 * nothing left over from a dead worker can settle a newer one's calls.
 */
interface WorkerInstance {
  /** Asks the worker whether it still answers, while a command is in flight. */
  check?: NodeJS.Timeout;
  /** Its commands' looks macOS may be asking about, each one's stop by id. */
  macosWatches: Map<string, () => void>;
  pending: Map<number, PendingExec>;
  post: (message: ToWorker) => void;
  retired: boolean;
  /** Process trees the worker started whose leader it has not seen settle. */
  trees: Set<number>;
  /** Checks in a row the worker has sent nothing between. */
  unanswered: number;
  worker: BashWorker;
}

/**
 * How often a worker running a command is asked whether it still answers, and
 * how many checks in a row it may miss before it is taken for stuck: a minute
 * in all. The most an ordinary command keeps it from answering is about a
 * second, and the waits it makes for the sandbox end within 15. Checks are
 * counted rather than time, so a computer that slept is not a stuck worker.
 */
const CHECK_EVERY_MS = 5000;
const CHECKS_MISSED = 12;

const QUITTING = "The app is quitting.";

let factory: BashWorkerFactory | undefined;
let current: undefined | WorkerInstance;
let nextId = 0;
let stopped = false;

/**
 * Whether `createBashEnv` runs the interpreter in the worker: whenever the host
 * has said how to start one.
 */
export function bashWorkerEnabled(): boolean {
  return factory !== undefined;
}

/**
 * The registry's answer for one bash call's scripts, held to the chat's
 * folder rules as the shell's own `instrument` is. The rules are read at the
 * first request, once for the call. A script's `agent-browser` runs in
 * `mainBash`, the shell the worker's own `agent-browser` comes back to.
 */
function scriptAnswer(
  options: BashEnvOptions,
  mainBash: () => Promise<BashRunner>,
): ChannelAnswer {
  const role = options.role ?? "task";
  let answer: Promise<ChannelAnswer> | undefined;
  return async (request, signal, from) => {
    answer ??= chatRules({
      chatId: options.chatId,
      folders: options.folders,
      partId: options.callPartId,
      sessionId: options.sessionId,
    }).then((rules) =>
      answerChannel({
        chatId: options.chatId,
        layout: roleLayout({
          chatId: options.chatId,
          folders: options.folders,
          role,
          rules,
        }),
        ...(options.model === undefined ? {} : { model: options.model }),
        ...(options.callPartId === undefined
          ? {}
          : { partId: options.callPartId }),
        role,
        runBrowser: browserThrough(mainBash),
        services: options.services,
        sessionId: options.sessionId,
      }),
    );
    return (await answer)(request, signal, from);
  };
}

/**
 * A shell whose interpreter, filesystem and host-work commands run in one
 * long-lived worker shared by every call, and whose
 * `MAIN_THREAD_COMMANDS` come back here to run against a shell built on this
 * thread from the same options.
 */
export function createRemoteBash(
  options: BashEnvOptions,
  mainBashFactory: () => Promise<BashRunner>,
  /** What answers a script's `instrument`, where not the registry's dispatcher for the exec. */
  answerScript?: ChannelAnswer,
): BashRunner {
  return {
    exec: async (
      command,
      {
        signal,
        spillTo,
        ...execOptions
      }: ExecOptions & { spillTo?: string } = {},
    ) => {
      // Read here, where the projects store is: the worker has none.
      const projects = await shellProjects(options.chatId);
      return new Promise((resolve, reject) => {
        const instance = getInstance();
        const id = nextId++;
        const sink = currentShellOutputSink();
        const onAbort = () => {
          instance.post({ id, type: "abort" });
        };
        const settle = () => {
          signal?.removeEventListener("abort", onAbort);
          instance.pending.delete(id);
          if (instance.pending.size === 0) {
            clearInterval(instance.check);
            instance.check = undefined;
            instance.worker.unref();
          }
        };
        const entry: PendingExec = {
          answerScript:
            answerScript ??
            scriptAnswer(
              options,
              () => (entry.mainBash ??= entry.mainBashFactory()),
            ),
          askAppCommandGate: (name) =>
            appCommandGate(options.services.apps, name),
          calls: new Map(),
          commandRuns: currentCommandRuns(),
          inContext: AsyncLocalStorage.snapshot(),
          mainBashFactory,
          reject: (error) => {
            settle();
            reject(error);
          },
          resolve: (result) => {
            settle();
            resolve(result);
          },
          signal,
          sink,
          sinkDone: Promise.resolve(),
          trees: currentSubprocessTreeListener(),
        };
        instance.pending.set(id, entry);
        // A worker with nothing in flight must not hold the process open, and
        // one with a call in flight must: an awaited result is not a handle.
        instance.worker.ref();
        checkAnswers(instance);
        try {
          const chatId = resolveChat(options.chatId);
          instance.post({
            bashEnv: omit(options, ["remainingYieldMs", "services"]),
            command,
            config: {
              ...pick(workspacePlaces(), WORKER_CONFIG_KEYS),
              programsWithoutSandbox: programsWithoutSandbox() ?? "not read",
            },
            execOptions,
            id,
            chat: chatId ? { dir: chatDir(chatId), id: chatId } : undefined,
            deletedChats: deletedChats(),
            path: programSearchPath(),
            projects,
            ...(spillTo !== undefined && { spillTo }),
            stream: sink !== undefined,
            timeZone: timeZoneStateOf().timeZone,
            type: "exec",
          });
        } catch (error) {
          // A value structured clone refuses (a function, say) never reached
          // the worker, so nothing there will answer for this id.
          entry.reject(
            error instanceof Error ? error : new Error(String(error)),
          );
          return;
        }
        signal?.addEventListener("abort", onAbort, { once: true });
        if (signal?.aborted) {
          onAbort();
        }
      });
    },
  };
}

/**
 * Ends the worker for the quit: what it still runs is stopped as when it
 * dies, and its end is not reported. A command after it is refused.
 */
export function stopBashWorker(): void {
  stopped = true;
  if (!current) {
    return;
  }
  const instance = current;
  settleOwed(instance, new Error(QUITTING));
  instance.post({ type: "shutdown" });
}

export function setBashWorkerFactory(next: BashWorkerFactory): void {
  factory = next;
}

/**
 * Starts the worker ahead of the first command when it is enabled, so its
 * module load happens in the background rather than in front of a tool call.
 */
export function warmBashWorker(): void {
  if (bashWorkerEnabled() && !stopped) {
    getInstance();
  }
}

function getInstance(): WorkerInstance {
  if (current) {
    return current;
  }
  if (stopped) {
    throw new Error(QUITTING);
  }
  if (!factory) {
    throw new Error(
      "The bash worker is enabled but no worker factory was set (setBashWorkerFactory).",
    );
  }
  const worker = factory({ name: "bash" });
  const instance: WorkerInstance = {
    macosWatches: new Map(),
    pending: new Map(),
    post: (message) => {
      worker.postMessage(message);
    },
    retired: false,
    trees: new Set(),
    unanswered: 0,
    worker,
  };
  worker.unref();
  worker.on("message", (message: FromWorker) => {
    instance.unanswered = 0;
    void onMessage(instance, message);
  });
  worker.on("error", (error: Error) => {
    retire(
      instance,
      new Error(`The bash worker crashed: ${error.message}`, { cause: error }),
    );
  });
  worker.on("exit", (code) => {
    retire(
      instance,
      new Error(
        `The shell stopped unexpectedly (code ${code}), and every command running in it was ended. The next command starts a new shell.`,
      ),
    );
  });
  current = instance;
  return instance;
}

/**
 * Asks the worker whether it still answers until nothing is in flight, and
 * replaces one that has stopped: every chat's commands wait on its one thread,
 * and a stop is a message to that same thread.
 */
function checkAnswers(instance: WorkerInstance) {
  if (instance.check) {
    return;
  }
  instance.unanswered = 0;
  instance.check = setInterval(() => {
    if (instance.unanswered >= CHECKS_MISSED) {
      retire(
        instance,
        new Error(
          "The shell stopped answering, and every command running in it was ended. The next command starts a new shell.",
        ),
      );
      void instance.worker.terminate();
      return;
    }
    instance.unanswered += 1;
    instance.post({ type: "ping" });
  }, CHECK_EVERY_MS);
  // The worker's own ref is what holds the process open for a command.
  instance.check.unref();
}

/** The signal of an exec still running, by its id. */
function execSignal(
  instance: WorkerInstance,
  exec: number | undefined,
): AbortSignal | undefined {
  return exec === undefined ? undefined : instance.pending.get(exec)?.signal;
}

async function onMessage(instance: WorkerInstance, message: FromWorker) {
  switch (message.type) {
    case "call": {
      await runProxiedCall(instance, message);
      return;
    }
    case "call-abort": {
      for (const entry of instance.pending.values()) {
        entry.calls.get(message.callId)?.abort();
      }
      return;
    }
    case "capture-exception": {
      report(
        new ForwardedException(message.error, "bash-worker"),
        message.context,
      );
      return;
    }
    case "chunk": {
      const entry = instance.pending.get(message.id);
      if (entry?.sink) {
        const { sink } = entry;
        entry.sinkDone = entry.sinkDone
          .then(() => sink(message.text))
          .catch((error: unknown) => {
            report(error);
          });
      }
      // Acknowledged once delivered, which is what holds a chatty process
      // back: the worker's sink waits for this before reading more output.
      await entry?.sinkDone;
      instance.post({ seq: message.seq, type: "chunk-ack" });
      return;
    }
    case "error": {
      const entry = instance.pending.get(message.id);
      if (entry) {
        await entry.sinkDone;
        entry.reject(fromWireError(message.error));
      }
      return;
    }
    case "ran": {
      instance.pending
        .get(message.id)
        ?.commandRuns?.setRemote(message.rows, message.usedPaths);
      return;
    }
    case "result": {
      const entry = instance.pending.get(message.id);
      if (entry) {
        // Every chunk the worker sent before its result reaches the sink first,
        // so the streamed copy is whole by the time the run settles.
        await entry.sinkDone;
        entry.resolve(message.result);
      }
      return;
    }
    case "setup-touch": {
      instance.pending.get(message.id)?.inContext(() => {
        recordSetupTouch(message.touch);
      });
      return;
    }
    case "macos-watch": {
      instance.macosWatches.set(
        message.id,
        watchForMacosAsking(
          message.asker,
          message.root,
          execSignal(instance, message.exec),
        ),
      );
      return;
    }
    case "macos-unwatch": {
      instance.macosWatches.get(message.id)?.();
      instance.macosWatches.delete(message.id);
      return;
    }
    case "macos-folder-answer": {
      noteMacosFolderAnswer(message.hostPath, message.answer);
      return;
    }
    case "windows-protection-block": {
      const signal = execSignal(instance, message.exec);
      await raiseProtectionCard(
        { ...message.asker, signal },
        message.folder,
        message.programs,
      ).catch((error: unknown) => {
        // A command stopped since puts up no card, and has nobody to tell.
        if (!signal?.aborted) {
          throw error;
        }
      });
      return;
    }
    case "pong": {
      return;
    }
    case "capability": {
      await runProxiedCapability(instance, message);
      return;
    }
    case "tree": {
      const listener =
        message.id === undefined
          ? undefined
          : instance.pending.get(message.id)?.trees;
      if (message.state === "started") {
        instance.trees.add(message.pid);
        listener?.started(message.pid);
      } else {
        instance.trees.delete(message.pid);
        listener?.settled(message.pid);
      }
      return;
    }
    case "python-base-refresh": {
      refreshPythonBaseIfDue();
      return;
    }
    case "keep-original": {
      let answer: KeptAnswer = { more: false };
      try {
        answer = await keepOriginal(message.original);
      } finally {
        instance.post({
          answer,
          requestId: message.requestId,
          type: "keep-original-done",
        });
      }
      return;
    }
    case "grant-made-folder": {
      let isGranted = false;
      try {
        await grantMadeFolder(message.made);
        isGranted = true;
      } finally {
        instance.post({
          isGranted,
          requestId: message.requestId,
          type: "made-folder-done",
        });
      }
      return;
    }
    case "app-command": {
      const gate = await instance.pending
        .get(message.id)
        ?.askAppCommandGate(message.name)
        .catch(() => undefined);
      instance.post({
        ...(gate !== undefined && { gate }),
        requestId: message.requestId,
        type: "app-command-result",
      });
      return;
    }
    case "proxy-route": {
      const route = await installedRouteAnswer(message.origin).catch(
        () => undefined,
      );
      instance.post({
        ...(route !== undefined && { route }),
        requestId: message.requestId,
        type: "proxy-route-result",
      });
      return;
    }
    case "venv": {
      const result = await ensureVenv({
        chatId: message.chatId,
        venv: message.venv,
      });
      instance.post({
        requestId: message.requestId,
        result,
        type: "venv-result",
      });
      return;
    }
    case "python-environment": {
      const result = await ensurePythonEnvironmentHere({
        chatId: message.chatId,
        skillDir: message.skillDir,
      });
      instance.post({
        requestId: message.requestId,
        result,
        type: "python-environment-result",
      });
      return;
    }
  }
}

/** Reports a worker that ended on its own, and settles what it owed. */
function retire(instance: WorkerInstance, error: Error) {
  if (instance.retired) {
    return;
  }
  report(error);
  settleOwed(instance, error);
}

/**
 * Settles everything a dead worker owed: its execs fail, the commands it had
 * proxied here stop, and the process trees it started are ended, since nothing
 * on its side is left to do it.
 */
function settleOwed(instance: WorkerInstance, error: Error) {
  if (current === instance) {
    current = undefined;
  }
  instance.retired = true;
  for (const entry of instance.pending.values()) {
    for (const call of entry.calls.values()) {
      call.abort();
    }
    entry.reject(error);
  }
  for (const pid of instance.trees) {
    void terminateSubprocessTree(pid);
  }
  instance.trees.clear();
  for (const stop of instance.macosWatches.values()) {
    stop();
  }
  instance.macosWatches.clear();
}

/**
 * Runs one main-thread command for the worker, as a one-word script with the
 * worker's argv, cwd, environment and stdin, in a shell built here from the same
 * options, so it gets a context and filesystem of the same shape it would have
 * had in the worker.
 */
async function runProxiedCall(
  instance: WorkerInstance,
  message: Extract<FromWorker, { type: "call" }>,
) {
  const entry = instance.pending.get(message.id);
  if (!entry) {
    instance.post({
      callId: message.callId,
      error: toWireError(
        new Error(
          `${message.name}: the shell that ran this has already finished`,
        ),
      ),
      type: "call-error",
    });
    return;
  }
  const controller = new AbortController();
  entry.calls.set(message.callId, controller);
  try {
    entry.mainBash ??= entry.mainBashFactory();
    const bash = await entry.mainBash;
    const result = await entry.inContext(() =>
      bash.exec(message.name, {
        args: message.args,
        cwd: message.cwd,
        env: message.env,
        replaceEnv: true,
        signal: entry.signal
          ? AbortSignal.any([controller.signal, entry.signal])
          : controller.signal,
        stdin: message.stdin,
        stdinKind: "bytes",
      }),
    );
    instance.post({
      callId: message.callId,
      result: toWireResult(result),
      type: "call-result",
    });
  } catch (error) {
    instance.post({
      callId: message.callId,
      error: toWireError(error),
      type: "call-error",
    });
  } finally {
    entry.calls.delete(message.callId);
  }
}

/** Answers what one script's `instrument` asks for the worker, in the exec's async context. */
async function runProxiedCapability(
  instance: WorkerInstance,
  message: Extract<FromWorker, { type: "capability" }>,
) {
  const entry = instance.pending.get(message.id);
  // In `calls` beside the proxied commands, so the worker's `call-abort`
  // and a dying worker stop it the same way.
  const controller = new AbortController();
  entry?.calls.set(message.callId, controller);
  try {
    const reply = entry
      ? await entry.inContext(() =>
          entry.answerScript(
            message.request,
            entry.signal
              ? AbortSignal.any([controller.signal, entry.signal])
              : controller.signal,
            message.from,
          ),
        )
      : {
          error: {
            kind: "failed" as const,
            message: "the shell that ran this script has already finished.",
          },
        };
    instance.post({ callId: message.callId, reply, type: "capability-reply" });
  } catch (error) {
    instance.post({
      callId: message.callId,
      reply: {
        error: {
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        },
      },
      type: "capability-reply",
    });
  } finally {
    entry?.calls.delete(message.callId);
  }
}
