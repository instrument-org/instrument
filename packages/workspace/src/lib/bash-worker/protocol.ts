import { type CaptureContext } from "@instrument-org/shared";
import {
  type SerializedError,
  serializeError,
} from "@instrument-org/shared/exceptions";
import { type ExecOptions } from "just-bash";
import { type MessagePort } from "node:worker_threads";

import { type AbsolutePath, type ChatDir } from "../../schemas/paths";
import { type ChatId } from "../../schemas/chat-id";
import { type PersonChoice } from "../../types";
import {
  type ChannelReply,
  type ChannelRequest,
} from "../capabilities/channel";
import { type ScriptShell } from "../capabilities/context";
import { type AppCommandGate } from "../apps/command-gate";
import { type BashEnvOptions } from "../create-bash-env";
import { type ShellProjects } from "../chat/folder-reach";
import { type Asker } from "../chat/asks";
import { type SetupTouch } from "../setup-changes";
import { type CommandRun } from "../shell-commands/command-runs";
import { type ShellExecResult } from "../shell-output-spill";
import { type ProxyRoute } from "../system-proxy";
import { type VenvError } from "../venv";
import { type MadeFolder } from "../chat/grants";
import { type Original } from "../chat/turn-originals";
import { type KeptAnswer } from "../original-keeping-fs";
import { SubprocessTreeTerminationError } from "../subprocess-tree";
import { type WorkspacePlaces } from "../workspace-places";

/**
 * The workspace's places the worker gets. Its services are functions and
 * live objects on the host's thread, and the commands that need one run
 * there (`MAIN_THREAD_COMMANDS`).
 */
export const WORKER_CONFIG_KEYS = [
  "appVersion",
  "chatsDir",
  // Where this computer's folder is, which the rules close.
  "userDataDir",
  // Where the folder rules are read from, live, for each command.
  "workspaceMachineDir",
  "documentReader",
  "macHelperBinPath",
  "seatbeltHelperPath",
  "speechWorkerPath",
  "mxcExecPath",
  "nativeSandbox",
  "nodeExecEnv",
  // The Instrument folder, whose Files folder the shell names `INSTRUMENT_FILES`.
  "outputDir",
  "pnpmBinPath",
  "registryDir",
  "rootDir",
  "runtimeDir",
  "systemSkillsDir",
  "tempFolders",
  "uutilsDir",
  "uutilsOutsideSandbox",
  "uvBinPath",
  // Where each chat's work folder is, which the shell starts in.
  "workFoldersDir",
] as const satisfies readonly (keyof WorkspacePlaces)[];

export type FromWorker =
  | {
      args: string[];
      callId: number;
      cwd: string;
      env: Record<string, string>;
      id: number;
      name: string;
      /** Latin1, one char per byte, as the host passes it on with `stdinKind: "bytes"`. */
      stdin: string;
      type: "call";
    }
  | { callId: number; type: "call-abort" }
  | { error: WireError; id: number; type: "error" }
  | {
      context?: CaptureContext;
      error: SerializedError;
      type: "capture-exception";
    }
  | { id: number; touch: SetupTouch; type: "setup-touch" }
  /**
   * A command's look into `root` that waits, which the host's thread watches
   * for macOS's prompt about it until the matching unwatch.
   */
  | {
      asker: Asker;
      /** The exec whose command looks, whose stop ends the watch. */
      exec: number | undefined;
      id: string;
      root: string;
      type: "macos-watch";
    }
  | { id: string; type: "macos-unwatch" }
  /** Programs Windows' ransomware protection kept out of `folder`, which the chat's card says. */
  | {
      asker: Asker;
      /** The exec that ran them, whose stop keeps the card from going up. */
      exec: number | undefined;
      folder: string;
      programs: string[];
      type: "windows-protection-block";
    }
  /** What a read or listing learned of macOS's answer for a folder, for Settings. */
  | {
      answer: "allowed" | "denied";
      hostPath: string;
      type: "macos-folder-answer";
    }
  /** Answers a `ping`. */
  | { type: "pong" }
  | { id: number; result: WireResult; type: "result" }
  /**
   * What answered each command so far, whole: sent when a run adds a row or
   * fails, and once more before the exec's result or error.
   */
  | { id: number; rows: CommandRun[]; type: "ran"; usedPaths: string[] }
  | { id: number; seq: number; text: string; type: "chunk" }
  | {
      /** The exec that started it, whose run on the host is told its pid. */
      id: number | undefined;
      pid: number;
      state: "settled" | "started";
      type: "tree";
    }
  /** What a script's `instrument` asks, answered on the host's thread, where app credentials are. */
  | {
      callId: number;
      /** The shell of the command that started the script. */
      from?: ScriptShell;
      id: number;
      request: ChannelRequest;
      type: "capability";
    }
  | { chatId: ChatId; requestId: number; type: "venv"; venv: AbsolutePath }
  /** Whether a program is the command line of an app not yet connected, which the host's apps say. */
  | { id: number; name: string; requestId: number; type: "app-command" }
  /** A skill's Python environment, built on the host, which builds each one once. */
  | {
      chatId: ChatId;
      requestId: number;
      skillDir: AbsolutePath;
      type: "python-environment";
    }
  /** A due check of the base Python packages, which the host runs. */
  | { type: "python-base-refresh" }
  /** The system proxy's route to an origin, which only Electron's main process can ask Electron for. */
  | { origin: string; requestId: number; type: "proxy-route" }
  /**
   * What a file held before a write first replaces it, kept on the host,
   * which records the turn; the write waits for `keep-original-done`.
   */
  | { original: Original; requestId: number; type: "keep-original" }
  /** A new folder a command made directly in the home folder, granted to its chat on the host. */
  | { made: MadeFolder; requestId: number; type: "grant-made-folder" };

export type ToWorker =
  | {
      /** The shell to build, less what only the host's own commands use: `remainingYieldMs`, which `fg` reads, and the services. */
      bashEnv: Omit<BashEnvOptions, "remainingYieldMs" | "services">;
      command: string;
      config: WorkerConfig;
      execOptions: Omit<ExecOptions, "signal">;
      id: number;
      /**
       * The chat the shell runs in, resolved on the host's thread, which
       * keeps the folder index: the worker answers for this chat alone and never
       * reads the index itself.
       */
      chat: { dir: ChatDir; id: ChatId } | undefined;
      /** The deleted chats as the host knows them, whose folders the shell's rules close. */
      deletedChats: readonly ChatId[];
      /** The host's PATH as the command starts, which the login shell's read may have changed since the worker started. */
      path: string | undefined;
      /** The projects as the host read them, for the worker has no projects store. */
      projects: ShellProjects;
      /**
       * The file to write the output to where it is too large to send whole
       * (`spillLargeOutput`).
       */
      spillTo?: string;
      /** Whether the host has a background run's sink to stream native output into. */
      stream: boolean;
      /**
       * The host's time zone as the command starts, which the worker, a
       * process Chromium tells no change of the system's zone, takes as its
       * own (`followTimeZone`) for the shell's `TZ`.
       */
      timeZone: string;
      type: "exec";
    }
  | { callId: number; error: WireError; type: "call-error" }
  | { callId: number; result: WireResult; type: "call-result" }
  | { id: number; type: "abort" }
  /** Asks whether the worker still answers, while it runs a command. */
  | { type: "ping" }
  /** The app is quitting: the worker exits, running its own exit handlers. */
  | { type: "shutdown" }
  | { callId: number; reply: ChannelReply; type: "capability-reply" }
  | {
      requestId: number;
      result: undefined | VenvError;
      type: "venv-result";
    }
  | { gate?: AppCommandGate; requestId: number; type: "app-command-result" }
  /** No route where the lookup failed. */
  | { requestId: number; route?: ProxyRoute; type: "proxy-route-result" }
  | {
      requestId: number;
      result: { error: VenvError } | { venv: AbsolutePath };
      type: "python-environment-result";
    }
  /** Whether the turn takes more originals, and the note for the agent the write earned. */
  | { answer: KeptAnswer; requestId: number; type: "keep-original-done" }
  | { isGranted: boolean; requestId: number; type: "made-folder-done" }
  | { seq: number; type: "chunk-ack" };

/**
 * The argument main starts the shell's process with: the shell holds what
 * it tells its client, in the workspace's host process, until main grants
 * it the port to it (`ShellPortGrant`).
 */
export const GRANTED_PORT_ARGUMENT = "--granted-port";

/**
 * What main posts the shell's process on the channel it started it with,
 * beside the port the shell speaks to its client on from then on, its
 * client being in the workspace's host process (`shell-from-main.ts`). An
 * Electron utility process gets the port in the message's own list of
 * ports; a thread, which has no such list, gets it as `port`.
 */
export interface ShellPortGrant {
  port?: MessagePort;
  type: "shell-port";
}

/**
 * An error as it crosses to or from the worker: the shape a captured
 * exception is built from, so its own properties, its cause and an
 * AggregateError's errors survive. Structured clone keeps a custom error's
 * message but not its class, name or own properties, and callers tell some
 * apart with `instanceof`.
 */
export type WireError = SerializedError;

/** A command's result as it crosses to or from the worker, internal fields dropped. */
export type WireResult = Pick<
  ShellExecResult,
  | "env"
  | "exitCode"
  | "joinedStderr"
  | "metadata"
  | "spilled"
  | "stderr"
  | "stdout"
  | "stdoutKind"
>;

export type WorkerConfig = Pick<
  WorkspacePlaces,
  (typeof WORKER_CONFIG_KEYS)[number]
> & {
  /** Whether the person lets programs run where no sandbox holds them, as the command was sent. */
  programsWithoutSandbox: PersonChoice;
};

/** The error a `WireError` was made from, as near as one can be rebuilt. */
export function fromWireError({
  data,
  links = [],
  stack,
  type,
  value,
}: WireError): Error {
  const cause = links.find((link) => link.source === "cause");
  const errors = links.filter((link) => link.source.startsWith("errors["));
  const error = new Error(
    value,
    cause ? { cause: fromWireError(cause.error) } : undefined,
  );
  if (type === SubprocessTreeTerminationError.name) {
    Object.setPrototypeOf(error, SubprocessTreeTerminationError.prototype);
  }
  Object.assign(error, data);
  if (errors.length > 0) {
    Object.assign(error, {
      errors: errors.map((link) => fromWireError(link.error)),
    });
  }
  error.name = type;
  error.stack = stack;
  return error;
}

export function toWireError(error: unknown): WireError {
  return serializeError(error);
}

export function toWireResult(result: ShellExecResult): WireResult {
  return {
    env: result.env,
    exitCode: result.exitCode,
    joinedStderr: result.joinedStderr,
    metadata: result.metadata,
    ...(result.spilled && { spilled: result.spilled }),
    stderr: result.stderr,
    stdout: result.stdout,
    stdoutKind: result.stdoutKind,
  };
}
