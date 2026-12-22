import type { WorkspaceConfig } from "../../types";
import type { ViewRule } from "../refused-files";
import { z } from "zod";

/**
 * The messages between a client and the workspace's host process
 * (`host-main.ts`), as JSON-RPC 2.0 over a MessagePort, the envelope
 * `docs/plans/workspace-host-and-protocol.md` lays out so a command line
 * can later speak the same messages over a socket. The first call on every
 * connection is `hello`, which exchanges the protocol version and the build,
 * refused where either is not the host's own; the host answers nothing else
 * before it. Each side reads what the other
 * sends through these schemas and drops anything else.
 */

/** The version `hello` exchanges; raised when a message changes shape. */
export const HOST_PROTOCOL_VERSION = 2;

/** What the host process is started with, as its one argument. */
export const HostStartSchema = z.object({
  /**
   * Main's build (`bundledBuild`, or the app's version where unbundled),
   * which `hello` carries too and the host compares with its own.
   */
  build: z.string(),
  /**
   * The app's own program (main's `process.execPath`): this process runs
   * Electron's helper program, which the workspace must not start as Node or
   * name in its rules (`appExecPath`).
   */
  execPath: z.string(),
  /** Whether main answers the config's `answerTabAsk`. */
  canAnswerTabAsks: z.boolean(),
  /**
   * The launcher that asks the service syncing a folder to download a file
   * it keeps by name only (`download`), the one the records copier starts
   * with: the workspace's `requestDownload` runs it. Absent off macOS and in
   * a build without it.
   */
  downloader: z.string().optional(),
  /** Whether main answers the config's `windowCamera`. */
  hasCamera: z.boolean(),
  /** Whether main answers the config's `readPersonHistory`. */
  hasPersonHistory: z.boolean(),
  /** Whether main answers the config's `windowForChat`: whether there are windows. */
  hasWindow: z.boolean(),
  /**
   * When main's process started, in epoch ms: what this device's records
   * left in flight from then on was cut off by an earlier run of this
   * process ending while the app stayed open (`ChatRecordsOptions.launchedAt`).
   */
  launchedAt: z.number(),
  /**
   * The Mac's own module (`instrument-mac.node`), where main loads it from;
   * absent off macOS and in a build without it.
   */
  nativeModulePath: z.string().optional(),
  /** The main process, whose end the host watches for (`watchParent`). */
  parentPid: z.number().int(),
  /**
   * Which of main's starts of a host this is, counted from 1: what `hello`
   * answers, so main can tell a run that ended from the next.
   */
  run: z.number().int().positive(),
  /** Whether the development seams (holding and crashing the host) answer. */
  seams: z.boolean(),
  /**
   * The rule the app's own ways of showing a file refuse by, each folder
   * also where it really is, as main makes it for itself (`appViewRule`):
   * the workspace's `isRefusedFile` answers by it. Absent where main
   * refuses no file.
   */
  viewRule: z
    .object({
      chatCopies: z.array(z.string()).readonly(),
      refused: z.array(z.string()).readonly(),
      viewable: z.array(z.string()).readonly(),
      work: z.array(z.string()).readonly(),
    })
    .optional() satisfies z.ZodType<ViewRule | undefined>,
  /** The workspace's machine folder: the one workspace this process hosts. */
  workspaceMachineDir: z.string(),
});
export type HostStart = z.output<typeof HostStartSchema>;

/**
 * The exit code of a host whose start could not be read: starting it again
 * with the same start ends the same way.
 */
export const HOST_BAD_START_EXIT_CODE = 78;

/**
 * What main sends the host on its parent port, with one end of a
 * `MessageChannelMain` transferred beside it, named for what the port
 * carries:
 *
 * - `control`: these messages, with the nonce the first `hello` on that
 *   port has to carry, so only the client main gave the port to speaks on
 *   it.
 * - `main`: the host's calls to main.
 * - `host`: main's calls to the running workspace.
 * - `shell`: one of the agent's shell processes, which main forked.
 * - `window`: one window's calls to the running workspace, with the window
 *   named by its `webContents` id.
 */
export const HostPortGrantSchema = z.discriminatedUnion("name", [
  z.object({
    name: z.literal("control"),
    nonce: z.string(),
    t: z.literal("port"),
  }),
  z.object({ name: z.literal("main"), t: z.literal("port") }),
  z.object({ name: z.literal("host"), t: z.literal("port") }),
  z.object({ name: z.literal("shell"), t: z.literal("port") }),
  z.object({
    name: z.literal("window"),
    t: z.literal("port"),
    webContentsId: z.number().int(),
  }),
]);
export type HostPortGrant = z.output<typeof HostPortGrantSchema>;

/**
 * What main posts to a page about its window's port to the running
 * workspace, with the nonce the page was given through its preload: a port
 * for a run, posted beside it with the run it belongs to
 * (`workspace-port`), or word that no run of the host process follows, so
 * no port will (`workspace-stopped`).
 */
export type WindowPortMessage =
  | { nonce: string; run: number; type: "workspace-port" }
  | { nonce: string; type: "workspace-stopped" };

const IdSchema = z.union([z.string(), z.number()]);

export const HelloParamsSchema = z.object({
  build: z.string(),
  /** Who is calling: `studio` for the main process. */
  client: z.string(),
  nonce: z.string(),
  protocolVersion: z.number().int(),
});

export const HelloResultSchema = z.object({
  build: z.string(),
  /**
   * When the host's script began, its modules loaded, in milliseconds since
   * the epoch, which tells main how much of the wait for `hello` was loading.
   */
  loadedAt: z.number(),
  nonce: z.string(),
  /** The host's own process, as the operating system names it. */
  pid: z.number().int(),
  /** When the host's process started, in milliseconds since the epoch (`performance.timeOrigin`). */
  processStartedAt: z.number(),
  protocolVersion: z.number().int(),
  /** The run the host was started as (`HostStart.run`). */
  run: z.number().int(),
});
export type HelloResult = z.output<typeof HelloResultSchema>;

/** What `ping` answers: how the host has been since the ping before. */
export const HostPingSchema = z.object({
  /** The longest the host's event loop was held since the ping before, in milliseconds. */
  eventLoopDelayMaxMs: z.number(),
  /** The host's JavaScript heap in use, in bytes. */
  heapUsedBytes: z.number(),
  /**
   * Whether the host's inspector is open (`inspector.url()`), so a debugger
   * may hold it at a breakpoint: main counts no unanswered ping meanwhile.
   */
  inspecting: z.boolean(),
});
export type HostPing = z.output<typeof HostPingSchema>;

/** How often main sends a started host `ping`. */
export const HOST_PING_EVERY_MS = 5_000;

/**
 * How many pings in a row main lets go by with one unanswered before it
 * kills the host as `unresponsive`: 30 s at one every `HOST_PING_EVERY_MS`,
 * and never less after the host's thread was last free. Counted by the
 * pings' timer rather than the clock, so a computer that slept, or a main
 * thread that was held, adds one late tick and not the whole time away.
 */
export const HOST_UNANSWERED_PINGS_LIMIT = 6;

/**
 * What opens a line the host's watchdog writes to its stderr for main to
 * read (`HostWatchdogNote` as JSON after it), rather than for the log. The
 * watchdog runs in a thread of its own, so it writes while the host's
 * thread is held, when nothing on the host's ports answers.
 */
export const HOST_WATCHDOG_NOTE = "workspace-host-watchdog ";

/** A stack of the host's thread the watchdog took, or why it took none. */
export const HostThreadStackSchema = z.union([
  z.object({
    /**
     * The frames, innermost first, each `name (file:line:column)` with no
     * folders; a deep stack's middle left out as `…`.
     */
    frames: z.array(z.string()),
    /** How long the thread took to answer, which is long when it was outside JavaScript. */
    waitedMs: z.number(),
  }),
  z.object({ failed: z.string() }),
]);
export type HostThreadStack = z.output<typeof HostThreadStackSchema>;

/**
 * What the host's watchdog tells main about a held thread: written once the
 * thread has gone a few seconds without getting back to its event loop,
 * again when its inspector opens or closes while held, and with the
 * thread's stack before main's heartbeat would kill it.
 */
export const HostWatchdogNoteSchema = z.object({
  /** How long the thread has been held, time the whole process was held left out. */
  heldMs: z.number(),
  /**
   * Whether the inspector was open when the thread was last free, so a
   * debugger may be holding it at a breakpoint: main kills no host while so.
   */
  inspecting: z.boolean(),
  stack: HostThreadStackSchema.optional(),
});
export type HostWatchdogNote = z.output<typeof HostWatchdogNoteSchema>;

export const HostRequestSchema = z.discriminatedUnion("method", [
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    method: z.literal("hello"),
    params: HelloParamsSchema,
  }),
  /** Answers, then the host exits. */
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    method: z.literal("shutdown"),
  }),
  /**
   * Answered at once with a `HostPing`: how main tells a host that is up
   * from one that is stuck.
   */
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    method: z.literal("ping"),
  }),
  /** Starts the workspace, answered once it has started; a second is refused. */
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    method: z.literal("start"),
  }),
]);
export type HostRequest = z.output<typeof HostRequestSchema>;

/** Error codes past JSON-RPC's own, in the range it leaves to servers. */
export const HOST_ERROR = {
  /** `hello` came with a nonce other than the port's. */
  badNonce: -32_002,
  /** A call other than `hello` came first. */
  helloFirst: -32_003,
  /** `start` came after one before it; `data` is nothing. */
  startedAlready: -32_004,
  /** The workspace did not start; `data` is the error, as it crosses (`toWireError`). */
  startFailed: -32_005,
  /** The client speaks another protocol version: another build. */
  protocolMismatch: -32_001,
  /**
   * The client is another build than the host's own bundle, as when an
   * update replaced the app's files under the running app.
   */
  buildMismatch: -32_006,
} as const;

export const HostResponseSchema = z.union([
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    result: z.unknown(),
  }),
  z.object({
    error: z.object({
      code: z.number().int(),
      data: z.unknown().optional(),
      message: z.string(),
    }),
    id: IdSchema.nullable(),
    jsonrpc: z.literal("2.0"),
  }),
]);
export type HostResponse = z.output<typeof HostResponseSchema>;

/**
 * The calls main answers the host that may change what the host reads of
 * main's state with no event to say so: an account's token, which a refresh
 * writes without telling anyone (and a refresh on a timer, which the next
 * provider request's `refreshExpiredCredentials` catches). Main reads those
 * parts of its state again after answering one, and pushes what changed
 * before the answer goes out (`checkMainStateAfterAnswer`). Each is the
 * call's path in what main serves.
 */
export const CHANGES_STATE_WITH_NO_EVENT: readonly string[] = [
  "config.refreshExpiredCredentials",
  "config.replaceRefusedCredential",
] satisfies `config.${keyof WorkspaceConfig & string}`[];

/**
 * The build both main and the host process were bundled as, which the app's
 * build stamps into each (`__INSTRUMENT_BUILD__`); undefined where the code
 * runs unbundled, as in tests and the evals, where nothing can replace one
 * side's files under the other.
 */
declare const __INSTRUMENT_BUILD__: string | undefined;

export function bundledBuild(): string | undefined {
  return typeof __INSTRUMENT_BUILD__ === "string"
    ? __INSTRUMENT_BUILD__
    : undefined;
}
