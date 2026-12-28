import type { CaptureExceptionFunction } from "@instrument-org/shared";
import type { StoreId } from "../../schemas/store-id";
import type { AgentSession, BrowserConfig, BrowserTargetId } from "../../types";
import type { AbsolutePath } from "../../schemas/paths";
import type { HostFiles } from "../host-files";
import type { HostedFeatures } from "../hosted-features";
import type { ModelAccess } from "../model-access/model-access";
import type { PersonData } from "../person-data";
import type { WorkspacePrinting } from "../printing/workspace-printing";
import type { PreferenceReads } from "../settings/preference-reads";
import type { TabHost } from "../tab-host";
import type { WorkspacePlaces } from "../workspace-places";
import type { WorkspaceAreas } from "../workspace-services";
import type { WorkspaceTrash } from "../workspace-trash";
import type { PagePicker } from "../chat/page-pickers";
import type { notePageDownload } from "../chat/page-downloads";
import type { MediaSession } from "../chat/sign-in-wake";
import type { SignInPages } from "../apps/sign-in-pages";
import type { ReportUnseenError } from "../reporter";
import type { LayoutMarks } from "../layout-marks";
import type { CopyStatus } from "../local-records/copier-protocol";
import type { TakenIn } from "../local-records/records-copy";
import type { ViewRule } from "../refused-files";
import type { ProxyRoute } from "../system-proxy";
import type { AppListsState } from "./main-state/app-lists";
import type { BrowserReadName, BrowserState } from "./main-state/browser";
import type { FilesState } from "./main-state/files";
import type { HostedState } from "./main-state/hosted";
import type { ModelsState } from "./main-state/models";
import type { PreferencesState } from "./main-state/preferences";
import type { TabHostState } from "./main-state/tab-host";
import type { TimeZoneState } from "./main-state/time-zone";
import { z } from "zod";

/**
 * What crosses between the workspace's host process (`host-main.ts`) and
 * the processes that talk to it, in one place: how a connection opens, what
 * main keeps that the host reads, every service main serves the host and
 * why each of its functions lives in main, how the host has each function
 * of its workspace's services, what main tells the host one way, and the
 * errors that cross.
 * `crossing.ts` holds how they cross, and
 * `docs/architecture/workspace-host-wire.md` lists every procedure on every
 * port, generated from this file and the routers.
 *
 * The control port speaks JSON-RPC 2.0 over a MessagePort, the envelope
 * `docs/plans/workspace-host-and-protocol.md` lays out so a command line
 * can later speak the same messages over a socket. The first call on every
 * connection is `hello`, which exchanges the protocol version and the build,
 * refused where either is not the host's own; the host answers nothing else
 * before it. Each side reads what the other sends through these schemas and
 * drops anything else.
 *
 * This file imports only zod and types, so every process can read it, and
 * main takes every type of the contract from it.
 */

// The contract's types that live beside their code.
export type { WorkspaceRouter } from "../../rpc";
export type { AgentFacts } from "../agent-facts";
export type { AgentNews } from "../agent-news";
export type { AgentWord } from "../follow-agent";
export type {
  AgentPages,
  BrowserConfig,
  BrowserEvent,
  BrowserTarget,
  HumanCheck,
  JudgedDocument,
  KeyFileName,
  KeyFileRead,
  PageFiles,
  PageLayout,
  PageToOpen,
  PersonChoice,
  TablessPage,
  TabSound,
  TabSoundNews,
  WindowCamera,
} from "../../types";
export type { HostedFeatures } from "../hosted-features";
export type { TabHost } from "../tab-host";
export type { MapChanges } from "./map-changes";
export type { HostClient } from "./host-router";
export type { MainStateSource } from "./main-state";
export type {
  AppListsState,
  BrowserState,
  FilesState,
  HostedState,
  ModelsState,
  PreferencesState,
  TabHostState,
  TimeZoneState,
};

/** The version `hello` exchanges; raised when a message changes shape. */
export const HOST_PROTOCOL_VERSION = 34;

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
  /** Whether main's tab host answers what an agent asks of the tabs (`tabs`). */
  canAnswerTabAsks: z.boolean(),
  /**
   * The launcher that asks the service syncing a folder to download a file
   * it keeps by name only (`download`), the one the records copier starts
   * with: the workspace's `requestDownload` runs it. Absent off macOS and in
   * a build without it.
   */
  downloader: z.string().optional(),
  /** Whether main's tab host answers `windowCamera`. */
  hasCamera: z.boolean(),
  /** Whether main's person data answers `readPersonHistory`. */
  hasPersonHistory: z.boolean(),
  /**
   * Whether main has windows: whether its tab host opens agents' pages
   * (`pages`), and its browser has a window behind it.
   */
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
  /**
   * Our API, whose relay a vendor sends back a sign-in made with the app's
   * own client to, and which redeems its code where it holds the client's
   * secret. Absent where main shows no sign-in's pages.
   */
  signInRelay: z.string().optional(),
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

const HelloParamsSchema = z.object({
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
 *
 * Only pings the host was using the CPU through count: one that only waits,
 * on a disk say, is left several minutes (`HostSupervisor`).
 *
 * That is the budget for any synchronous work on the host's thread: a busy
 * hold past 30 s ends every chat's turn, so each one stays well under it, behind
 * a worker's time limit or a cap on what it walks where it can grow.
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
const HostThreadStackSchema = z.union([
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

/*
 * Main's state: what main keeps that the workspace reads synchronously,
 * which the host keeps a copy of. Main sends each run all of it first
 * (`mainState`) and then each change (`mainStateChanged`), one part per
 * service.
 */

/** What main keeps that the workspace reads synchronously, pushed to the host as it changes. */
export type MainState = AppListsState &
  BrowserState &
  FilesState &
  HostedState &
  ModelsState &
  PreferencesState &
  TabHostState &
  TimeZoneState;

/*
 * The rows: each function main serves the host, by its place in one of
 * main's services (`MainServices`), with how it crosses. `crossing.ts`
 * serves them and hands the host its stand-ins.
 */

/**
 * How one function main serves the host crosses:
 *
 * - `call`: answered once; its arguments go as they are, an `AbortSignal`
 *   among them, or in an options argument's `signal`, as the call's own
 *   signal, and an answer of bytes comes back as a `Buffer`.
 * - `json`: a `call` whose answer crosses as JSON text, for a large answer
 *   of JSON's own values (a CDP answer): one `JSON.stringify` and the clone
 *   of one string, where an object takes oRPC's walk of every value and a
 *   structured clone of the whole.
 * - `stream`: answered with what it yields, item by item, until the call's
 *   signal aborts or the stream ends.
 * - `notice`: told one way through the notice lane (`noticeLane`), returning
 *   at once, as the synchronous function it stands for does; the host's
 *   stand-in answers a promise that settles once main has applied it.
 */
export type RowKind = "call" | "json" | "notice" | "stream";

/**
 * How a function answering `R` may cross, so the host's stand-in answers as
 * the function's own type says: a promise of an async iterable as a
 * `stream`, any other promise as a `call` or `json`, and nothing as a
 * `notice`. A function answering a value at once crosses no way: the host
 * reads it from its copy of main's state instead.
 */
type RowKindOf<R> = [R] extends [PromiseLike<infer A>]
  ? [A] extends [AsyncIterable<unknown>]
    ? "stream"
    : "call" | "json"
  : [R] extends [undefined | void]
    ? "notice"
    : never;

/**
 * The rows of `T`: each function main serves, by its name in `T`, with how
 * it crosses, and the rows of each group of functions under it. A member
 * not named is not served. A table written `as const satisfies RowTable<T>`
 * names only members of `T`.
 */
export type RowTable<T> = {
  [K in keyof T]?: NonNullable<T[K]> extends (...args: never[]) => infer R
    ? RowKindOf<R>
    : RowTable<NonNullable<T[K]>>;
};

/** Each row of a table `R` by its dotted path (`browser.capture.frame`). */
export type RowPath<R, Prefix extends string = ""> = {
  [K in keyof R & string]: R[K] extends RowKind
    ? `${Prefix}${K}`
    : RowPath<R[K], `${Prefix}${K}.`>;
}[keyof R & string];

/** The kind of the row of `R` at the dotted path `P`. */
type RowAt<R, P extends string> = P extends `${infer Group}.${infer Rest}`
  ? Group extends keyof R
    ? RowAt<R[Group], Rest>
    : never
  : P extends keyof R
    ? R[P]
    : never;

/*
 * Main's services: what the host asks of main, each with its rows. One
 * named as an area of the workspace's services has that area's own names
 * for its functions.
 */

/**
 * The in-app browser: all of `BrowserConfig` but its synchronous reads,
 * which the host answers from its copy of main's state (`BrowserState`),
 * and whether it has a window, which the host's start says
 * (`HostStart.hasWindow`).
 */
export type BrowserService = Omit<
  BrowserConfig,
  BrowserReadName | "hasNoWindow"
>;

const browserRows = {
  capture: {
    frame: "call",
    hold: "call",
    printToPDF: "call",
    release: "notice",
  },
  contentBlocking: "call",
  discardTarget: "call",
  events: "stream",
  getLoadedDocumentUrl: "call",
  humanCheck: "call",
  humanCheckPassed: "call",
  listTargets: "call",
  memoryLevel: "call",
  pageLayout: "call",
  sendCommand: "json",
  setAgentFileRoots: "call",
  sleepGuest: "notice",
  tabSound: "call",
  takeTabSoundNews: "call",
  whenTargetDestroyed: "call",
  zoomOutForAgent: "call",
} as const satisfies RowTable<BrowserService>;

/**
 * What the system says of the person's files and drives, and the Mac bridge
 * to their apps. The rest of what main has of the files the host answers
 * itself (`FilesState`).
 */
export type FilesService = Pick<
  HostFiles,
  "driveNames" | "ensureOutputFolderIcon" | "macAppAccess"
>;

const filesRows = {
  driveNames: "call",
  ensureOutputFolderIcon: "call",
  macAppAccess: "call",
} as const satisfies RowTable<FilesService>;

/** The hosted limiter. */
export type HostedService = Pick<HostedFeatures, "hostedLimiter">;

const hostedRows = {
  hostedLimiter: { acquire: "call", release: "notice" },
} as const satisfies RowTable<HostedService>;

/**
 * The models: the routes kept in main's workspace state, the account and
 * its state, the key files main seals, what the sign-ins need of main, and
 * what a web search is sent with. The connections main signs in to the host
 * reads from its copy of main's state (`ModelsState`), and the account's
 * last-read state from the hosted features (`HostedState`).
 */
export type ModelsService = Pick<
  ModelAccess,
  | "getUser"
  | "keyFiles"
  | "planSignIns"
  | "platformSearchRequest"
  | "storedModelRoutes"
> & {
  accountState?: Pick<NonNullable<ModelAccess["accountState"]>, "read">;
  claudeAccount?: Omit<NonNullable<ModelAccess["claudeAccount"]>, "isRead">;
};

const modelsRows = {
  accountState: { read: "call" },
  claudeAccount: { status: "call", statusKnown: "call", usage: "call" },
  getUser: "call",
  keyFiles: { canSave: "call", read: "call", write: "call" },
  planSignIns: {
    chatGPTRedirectURI: "call",
    focusApp: "notice",
    openPage: "call",
    setup: "call",
  },
  platformSearchRequest: "call",
  storedModelRoutes: { read: "call", remember: "notice" },
} as const satisfies RowTable<ModelsService>;

/** What the app knows of the person: their bookmarks, history, sites and location. */
export type PersonDataService = PersonData;

const personDataRows = {
  approximateLocation: "call",
  bookmarks: { change: "call", list: "call" },
  browserHasSiteData: "call",
  readBrowserSites: "call",
  readPersonHistory: "call",
} as const satisfies RowTable<PersonDataService>;

/**
 * The agent's settings. The person's other settings and the Developer
 * flags the host reads from its copy of main's state (`PreferencesState`).
 */
export type PreferencesService = Pick<PreferenceReads, "appSettings">;

const preferencesRows = {
  appSettings: { list: "call", set: "call" },
} as const satisfies RowTable<PreferencesService>;

/** Printing. */
export type PrintingService = WorkspacePrinting;

const printingRows = {
  pdfOfPage: "call",
  printSilently: "call",
} as const satisfies RowTable<PrintingService>;

/**
 * What a sign-in to an app needs of main: its callback server, and the
 * window's own browser. The rest of it runs in the host, which keeps it in
 * memory alone.
 */
const signInPagesRows = {
  end: "call",
  expectPage: "call",
  listen: "stream",
} as const satisfies RowTable<SignInPages>;

/**
 * The windows and tabs main keeps. The pages with no tab the host reads from
 * its copy of main's state (`TabHostState`).
 */
export type TabHostService = Pick<
  TabHost,
  "guideStepOf" | "pages" | "tabs" | "windowCamera"
>;

const tabHostRows = {
  guideStepOf: "call",
  pages: { close: "call", open: "call" },
  tabs: { act: "call", read: "call" },
  windowCamera: { capture: "call", frame: "call", pageShows: "call" },
} as const satisfies RowTable<TabHostService>;

/** Where the workspace reports its errors. */
export interface TelemetryService {
  captureException: CaptureExceptionFunction;
  /** Absent, nobody is told of an error the person has no sign of. */
  reportUnseenError?: ReportUnseenError;
}

const telemetryRows = {
  captureException: "notice",
  reportUnseenError: "notice",
} as const satisfies RowTable<TelemetryService>;

/** Moving things to the Trash, and putting them back. */
export type TrashService = WorkspaceTrash;

const trashRows = {
  putBackFromTrash: "call",
  trashItem: "call",
  trashItemUndoably: "call",
} as const satisfies RowTable<TrashService>;

/**
 * Main's records copier as the host reaches it: main relays its one copier
 * client, call by call, so the copier stays the one sender for this device.
 * A kind of file is named by its id (`CopiedKind.id`), and each stream runs
 * until its signal aborts.
 */
export interface CopierService {
  /** Each set of files of the local copy that taking in or a set-aside changed (`subscribe`). */
  changes(signal: AbortSignal): Promise<AsyncIterable<string[]>>;
  /** Says a chat is back in the local copy, whose note the host took away (`sendPutBack`). */
  chatPutBack(chat: string): Promise<void>;
  /** Says the local copy of a chat is in the Trash (`chatTrashed`). */
  chatTrashed(chat: string): Promise<void>;
  fetched(): Promise<void>;
  /** Each list of chats some computer purged that the copier holds until each is judged (`onHeldChats`). */
  heldChats(signal: AbortSignal): Promise<AsyncIterable<string[]>>;
  /** Says whether a chat the copier holds stays (`judged`). */
  judged(chat: string, stays: boolean): Promise<void>;
  /** Asks the copier to look at the workspace folder. */
  look(): Promise<void>;
  /** Settles once the copier has looked at the workspace folder once. */
  lookedOnce(): Promise<void>;
  /** Each list of chat files, any device's, the copier took in or set aside (`onChatFiles`). */
  chatFiles(signal: AbortSignal): Promise<AsyncIterable<string[]>>;
  ownReady(file: string, waitMs: number): Promise<void>;
  /** Answers once the copier has nothing waiting; for tests. */
  settled(): Promise<void>;
  /** The copier's status as it last said it, where it has, then each it says. */
  statuses(signal: AbortSignal): Promise<AsyncIterable<CopyStatus>>;
  takeIn(kinds: string[]): Promise<TakenIn>;
  takeInOwn(kind: string, waitMs: number): Promise<boolean>;
}

/**
 * The plain values the workspace starts with, which main reads where it
 * runs: which app and device it runs as, its folders, and the programs it
 * runs. `reasoningEffort` and `tempFolders` are set by scripts and evals
 * that start a workspace, never by the app.
 */
export type StartValues = Omit<
  WorkspacePlaces,
  "chatsDir" | "legacyTasksDir" | "rootDir" | StartPath
> & {
  [K in keyof Pick<
    WorkspacePlaces,
    StartPath
  >]: WorkspacePlaces[K] extends AbsolutePath ? string : string | undefined;
} & {
  /**
   * Whether 1.x may have left tasks at the workspace's top level, which it
   * did only in the app's own data: then `legacyTasksDir` is its `tasks/`.
   */
  legacyTasks?: boolean;
  rootDir: string;
};

/** The places a start value gives as a plain string, for the host to parse (`workspacePlacesOf`). */
type StartPath =
  | "directoryIconsDir"
  | "macHelperBinPath"
  | "mxcExecPath"
  | "outputDir"
  | "pnpmBinPath"
  | "registryDir"
  | "runtimeDir"
  | "seatbeltHelperPath"
  | "systemSkillsDir"
  | "userDataDir"
  | "uutilsDir"
  | "uvBinPath"
  | "workFoldersDir"
  | "workspaceDbFile"
  | "workspaceMachineDir";

/** What the host process asks main to set itself up (`process-setup.ts`). */
export interface HostSetupService {
  /**
   * Main's programs on this computer by bundle id, of those asked for, as
   * the workspace's finder of installed apps answers (`registerInstalledApps`).
   */
  installedApps(bundleIds: string[]): Promise<string[]>;
  /** How a request to `origin` goes, by the system's proxy settings as main reads them. Fails where main could not read them. */
  proxyRoute(origin: string): Promise<ProxyRoute>;
  /**
   * The workspace's start values, with the PATH programs run with as main
   * has it (`programSearchPath`) and whether the login shell has answered
   * it yet; an inbox message carries the answer once it lands.
   */
  startValues(): Promise<{
    loginShellAnswered: boolean;
    programSearchPath: string;
    /** Whether setup can still ask which AI to use (`startMovingDefaultModel`). */
    setupAsks: boolean;
    values: StartValues;
  }>;
}

/**
 * The workspace's layout marks, which main keeps in `workspace.json`,
 * written as each step of the layout migration finishes.
 */
export interface LayoutMarksService {
  /**
   * Keeps the marks `change` names in the `workspace.json` of the workspace
   * at `rootDir`, the one the migration was given, answering once they are
   * kept.
   */
  write(rootDir: string, change: LayoutMarks): Promise<void>;
}

/** One line the host logged, at its level. */
export interface HostLogLine {
  level: "debug" | "error" | "info" | "warn";
  line: string;
}

/** Main's log, where the host's own lines go. */
export interface LogsService {
  /** Writes `lines` to main's log under the host's scope, each at its level. */
  write(lines: HostLogLine[]): void;
}

/** A process tree run `run` of the host started under `pid`. */
export interface HostTree {
  pid: number;
  run: number;
}

/**
 * The process trees the host starts, which main ends when the run that
 * started them ends: a host that dies reaps nothing it started. The shells'
 * own trees reach main from the shells, which main forked.
 */
export interface ProcessesService {
  /** The tree's leader has settled, so main leaves the tree alone from now on. */
  treeSettled(tree: HostTree): void;
  /** A tree started, which main ends when its run ends unless it settles first. */
  treeStarted(tree: HostTree): void;
}

/**
 * The agent's shell processes, which main forks and grants the host a port
 * to: only main can fork a utility process, and main ends a run's shells,
 * and the process trees they started, when that run of the host ends.
 */
export interface ShellService {
  /**
   * Answers once the shell `start` answered `pid` for has exited, with its
   * exit code.
   */
  exited(shell: { pid: number }): Promise<{ code: number }>;
  /**
   * Starts a shell process for run `run` of the host and grants that run
   * the other end of its port, as `shell`, before answering with the
   * shell's pid. Fails, granting nothing, where the system refuses to start
   * the process or the run has ended.
   */
  start(shell: { run: number }): Promise<{ pid: number }>;
}

/** What the host asks of main, one service each. */
export interface MainServices {
  browser: BrowserService;
  copier: CopierService;
  files: FilesService;
  hosted: HostedService;
  hostSetup: HostSetupService;
  layoutMarks: LayoutMarksService;
  logs: LogsService;
  models: ModelsService;
  personData: PersonDataService;
  preferences: PreferencesService;
  printing: PrintingService;
  processes: ProcessesService;
  shell: ShellService;
  signInPages: SignInPages;
  tabHost: TabHostService;
  telemetry: TelemetryService;
  trash: TrashService;
}

/**
 * Every row main serves the host over the link's `main` port, by service
 * (`services`).
 */
export const MAIN_ROWS = {
  services: {
    browser: browserRows,
    copier: {
      changes: "stream",
      chatPutBack: "call",
      chatTrashed: "call",
      fetched: "call",
      heldChats: "stream",
      judged: "call",
      look: "call",
      lookedOnce: "call",
      chatFiles: "stream",
      ownReady: "call",
      settled: "call",
      statuses: "stream",
      takeIn: "call",
      takeInOwn: "call",
    },
    files: filesRows,
    hosted: hostedRows,
    hostSetup: {
      installedApps: "call",
      proxyRoute: "call",
      startValues: "call",
    },
    layoutMarks: { write: "call" },
    logs: { write: "notice" },
    models: modelsRows,
    personData: personDataRows,
    preferences: preferencesRows,
    printing: printingRows,
    processes: { treeSettled: "notice", treeStarted: "notice" },
    shell: { exited: "call", start: "call" },
    signInPages: signInPagesRows,
    tabHost: tabHostRows,
    telemetry: telemetryRows,
    trash: trashRows,
  },
} as const satisfies RowTable<{ services: MainServices }>;

/** A row main serves the host, by its dotted path (`services.browser.events`). */
export type MainRowPath = RowPath<typeof MAIN_ROWS>;

/**
 * Why a function main serves lives in main and not in the host:
 *
 * - `electron`: it calls what only Electron's main process has: the
 *   browser's views and sessions, windows, printing, the Trash, forking a
 *   utility process, the crash reporter, the system keyring that seals the
 *   key files the host keeps (`keyFiles`).
 * - `secret`: it reads or writes a credential main keeps encrypted, or
 *   sends a request signed with one: only main opens the stores those
 *   credentials are kept in. The saved keys, the ChatGPT and Grok accounts
 *   and the apps' keys and sign-ins are not among them: the host keeps
 *   them, in key files main seals for it.
 * - `person`: it waits on, or is attributed to, the person at the app:
 *   an ask in a window, or a permission the system asks on the app's
 *   behalf.
 * - `main-store`: it reads or writes a store main writes and its windows
 *   read: the preferences, the drafts, the bookmarks, the history, the workspace's state
 *   (the model routes the host keeps there among it), the workspace's
 *   layout marks, main's log.
 * - `shared-limit`: it is one thing the whole app keeps across runs of the
 *   host: the hosted limiter's leases, the records copier, which is this
 *   device's one sender, and the process trees main ends when a run does.
 * - `studio-code`: it runs code and files of the app's own that the
 *   workspace package does not carry: the Instrument folder's artwork,
 *   bundled with main, Windows' drive names by the PowerShell lookup main's
 *   Open With shares, and the installed Mac apps by the Mac bridge's
 *   Launch Services lookup, the address and anonymous headers our API's
 *   sign-in setup is asked with, and Claude Code's sign-ins, whether main
 *   has read them yet this launch, and their usage, read by running the
 *   copy of Claude Code main downloads. Nothing else
 *   holds it in main, and each is asked rarely: a window's first open, a
 *   listing of the drives, a setup guide's check, a sign-in, an account
 *   check. A host without the app goes without them.
 */
export type WhyInMain =
  | "electron"
  | "main-store"
  | "person"
  | "secret"
  | "shared-limit"
  | "studio-code";

/** Why each row main serves the host lives in main (`WhyInMain`). */
export const WHY_IN_MAIN = {
  "services.browser.capture.frame": "electron",
  "services.browser.capture.hold": "electron",
  "services.browser.capture.printToPDF": "electron",
  "services.browser.capture.release": "electron",
  "services.browser.contentBlocking": "electron",
  "services.browser.discardTarget": "electron",
  "services.browser.events": "electron",
  "services.browser.getLoadedDocumentUrl": "electron",
  "services.browser.humanCheck": "electron",
  "services.browser.humanCheckPassed": "electron",
  "services.browser.listTargets": "electron",
  "services.browser.memoryLevel": "electron",
  "services.browser.pageLayout": "electron",
  "services.browser.sendCommand": "electron",
  "services.browser.setAgentFileRoots": "electron",
  "services.browser.sleepGuest": "electron",
  "services.browser.tabSound": "electron",
  "services.browser.takeTabSoundNews": "electron",
  "services.browser.whenTargetDestroyed": "electron",
  "services.browser.zoomOutForAgent": "electron",
  "services.copier.changes": "shared-limit",
  "services.copier.chatFiles": "shared-limit",
  "services.copier.chatPutBack": "shared-limit",
  "services.copier.chatTrashed": "shared-limit",
  "services.copier.fetched": "shared-limit",
  "services.copier.heldChats": "shared-limit",
  "services.copier.judged": "shared-limit",
  "services.copier.look": "shared-limit",
  "services.copier.lookedOnce": "shared-limit",
  "services.copier.ownReady": "shared-limit",
  "services.copier.settled": "shared-limit",
  "services.copier.statuses": "shared-limit",
  "services.copier.takeIn": "shared-limit",
  "services.copier.takeInOwn": "shared-limit",
  "services.files.driveNames": "studio-code",
  "services.files.ensureOutputFolderIcon": "studio-code",
  "services.files.macAppAccess": "person",
  "services.hostSetup.installedApps": "studio-code",
  "services.hostSetup.proxyRoute": "electron",
  "services.hostSetup.startValues": "electron",
  "services.hosted.hostedLimiter.acquire": "shared-limit",
  "services.hosted.hostedLimiter.release": "shared-limit",
  "services.layoutMarks.write": "main-store",
  "services.logs.write": "main-store",
  "services.models.accountState.read": "secret",
  "services.models.claudeAccount.status": "studio-code",
  "services.models.claudeAccount.statusKnown": "studio-code",
  "services.models.claudeAccount.usage": "studio-code",
  "services.models.getUser": "secret",
  "services.models.keyFiles.canSave": "electron",
  "services.models.keyFiles.read": "electron",
  "services.models.keyFiles.write": "electron",
  "services.models.planSignIns.chatGPTRedirectURI": "electron",
  "services.models.planSignIns.focusApp": "electron",
  "services.models.planSignIns.openPage": "electron",
  "services.models.planSignIns.setup": "studio-code",
  "services.models.platformSearchRequest": "secret",
  "services.models.storedModelRoutes.read": "main-store",
  "services.models.storedModelRoutes.remember": "main-store",
  "services.personData.approximateLocation": "secret",
  "services.personData.bookmarks.change": "main-store",
  "services.personData.bookmarks.list": "main-store",
  "services.personData.browserHasSiteData": "electron",
  "services.personData.readBrowserSites": "electron",
  "services.personData.readPersonHistory": "main-store",
  "services.preferences.appSettings.list": "main-store",
  "services.preferences.appSettings.set": "main-store",
  "services.printing.pdfOfPage": "electron",
  "services.printing.printSilently": "electron",
  "services.processes.treeSettled": "shared-limit",
  "services.processes.treeStarted": "shared-limit",
  "services.shell.exited": "electron",
  "services.shell.start": "electron",
  "services.signInPages.end": "electron",
  "services.signInPages.expectPage": "electron",
  "services.signInPages.listen": "electron",
  "services.tabHost.guideStepOf": "main-store",
  "services.tabHost.pages.close": "electron",
  "services.tabHost.pages.open": "electron",
  "services.tabHost.tabs.act": "person",
  "services.tabHost.tabs.read": "person",
  "services.tabHost.windowCamera.capture": "electron",
  "services.tabHost.windowCamera.frame": "electron",
  "services.tabHost.windowCamera.pageShows": "electron",
  "services.telemetry.captureException": "electron",
  "services.telemetry.reportUnseenError": "secret",
  "services.trash.putBackFromTrash": "electron",
  "services.trash.trashItem": "electron",
  "services.trash.trashItemUndoably": "electron",
} as const satisfies Record<MainRowPath, WhyInMain>;

/*
 * Every function of the services the host's workspace runs on
 * (`servicesFromMain`), and of its telemetry, sorted once: the rows main
 * serves (`call`, `stream`, `notice`), and the functions the host answers
 * itself, from its copy of main's state (`mirror`) or from what it holds
 * (`host`).
 */

/** What the host has of main: the areas of its workspace's services, and where its errors go. */
export type HostServices = WorkspaceAreas & { telemetry: TelemetryService };

/**
 * Where main's rows sit in what the host has of main. Only the pages of an
 * app's sign-in are a service of their own to main and part of an area,
 * `apps`, to the workspace.
 */
export const ROWS_IN_SERVICES = {
  apps: { oauth: { pages: signInPagesRows } },
  browser: browserRows,
  files: filesRows,
  hosted: hostedRows,
  models: modelsRows,
  personData: personDataRows,
  preferences: preferencesRows,
  printing: printingRows,
  tabHost: tabHostRows,
  telemetry: telemetryRows,
  trash: trashRows,
} as const satisfies RowTable<HostServices>;

/**
 * The functions of `HostServices` main serves no row for:
 *
 * - `mirror`: answered from the host's copy of main's state (`MainState`).
 * - `host`: answered in the host: from its start, by its own reads of the
 *   system, or, for a web search, made in the host of the rows that hand
 *   it what the request is sent with (`platformWebSearch`).
 */
export const ANSWERED_IN_HOST = {
  "apps.appUse": "mirror",
  "apps.connections.change": "host",
  "apps.connections.get": "host",
  "apps.connections.list": "host",
  "apps.connections.remove": "host",
  "apps.forget": "host",
  "apps.getCredentials": "host",
  "apps.macIconStyle": "mirror",
  "apps.oauth.relayRedirectUrl": "host",
  "apps.oauth.relayTokenUrl": "host",
  "apps.oauth.store.clearClientInformation": "host",
  "apps.oauth.store.clearTokens": "host",
  "apps.oauth.store.getClientInformation": "host",
  "apps.oauth.store.getTokens": "host",
  "apps.oauth.store.requireSavable": "host",
  "apps.oauth.store.saveClientInformation": "host",
  "apps.oauth.store.saveRefreshedTokens": "host",
  "apps.oauth.store.saveTokens": "host",
  "apps.saveCredentials": "host",
  "apps.storedFor": "host",
  "browser.getTargetAddress": "mirror",
  "browser.getTargetMeta": "mirror",
  "browser.guestCost": "mirror",
  "browser.isGuestAsleep": "mirror",
  "browser.isGuestBusy": "mirror",
  "browser.isGuestEdited": "mirror",
  "browser.isGuestPopup": "mirror",
  "browser.pageTabCount": "mirror",
  "browser.personInputAt": "mirror",
  "browser.tabsWithSoundNews": "mirror",
  "files.cloudServiceOf": "host",
  "files.finderEntries": "host",
  "files.isDataless": "host",
  "files.isRefusedFile": "host",
  "files.macosPromptOnScreen": "host",
  "files.requestDownload": "host",
  "files.resolveAlias": "host",
  "hosted.isHostedFeatureAvailable": "mirror",
  "hosted.isPlatformSearchForEveryModel": "mirror",
  "hosted.webSearch": "host",
  "models.accountState.lastRead": "mirror",
  "models.allAIProviderConfigs": "mirror",
  "models.claudeAccount.isRead": "mirror",
  "models.defaultModelURI": "host",
  "models.disabledProviderConfigIds": "host",
  "models.getAIProviderConfigs": "mirror",
  "models.imageModelCache.read": "host",
  "models.imageModelCache.write": "host",
  "models.imageModelURI": "host",
  "models.modelCache.read": "host",
  "models.modelCache.write": "host",
  "models.modelRoutes.read": "host",
  "models.modelRoutes.remember": "host",
  "models.modelRoutes.unavailable": "mirror",
  "models.refreshExpiredCredentials": "host",
  "models.replaceRefusedCredential": "host",
  "models.videoModelCache.read": "host",
  "models.videoModelCache.write": "host",
  "models.videoModelURI": "host",
  "preferences.isFeatureOn": "mirror",
  "preferences.mayKeepHistory": "mirror",
  "preferences.mayOfferFeedback": "mirror",
  "preferences.mayShareActions": "mirror",
  "preferences.programsWithoutSandbox": "mirror",
  "tabHost.tablessPages.list": "mirror",
} as const satisfies Record<string, Exclude<Crossing, RowKind>>;

/** How one function of `HostServices` reaches the host. */
export type Crossing = RowKind | "host" | "mirror";

/** The rows main serves, by their dotted path in `HostServices`, each with its kind. */
type ServiceRows = {
  readonly [P in RowPath<typeof ROWS_IN_SERVICES>]: RowAt<
    typeof ROWS_IN_SERVICES,
    P
  >;
};

/** Each row of `table`, by its dotted path under `prefix`, with its kind. */
export function rowsByPath(
  table: object,
  prefix = "",
): Record<string, RowKind> {
  return Object.fromEntries(
    Object.entries(table).flatMap(([name, row]: [string, unknown]) =>
      typeof row === "object" && row !== null
        ? Object.entries(rowsByPath(row, `${prefix}${name}.`))
        : [[`${prefix}${name}`, row as RowKind]],
    ),
  );
}

/**
 * Every function of `HostServices` by its dotted path, with how it
 * reaches the host: its row's kind, read from `ROWS_IN_SERVICES`, or how the
 * host answers it (`ANSWERED_IN_HOST`).
 */
export const CROSSINGS = {
  // Each row's kind as `ROWS_IN_SERVICES` has it, which `ServiceRows` reads.
  ...(rowsByPath(ROWS_IN_SERVICES) as ServiceRows),
  ...ANSWERED_IN_HOST,
} satisfies Record<string, Crossing>;

/*
 * The inbox: what main tells the host one way, a numbered batch at a time
 * (`internal.inbox.post`), applied in the order main told it.
 */

/** One message main tells the host, named by `type`. */
export type InboxMessage =
  /** The person signed in to Instrument (`accountSignedIn`). */
  | { forImage?: MediaSession; type: "accountSignedIn" }
  /**
   * The app directory the API served, which main used in its own copy
   * (`applyServedAppCatalog`): the host uses it in its copy too.
   */
  | { document: unknown; type: "applyServedAppCatalog" }
  /**
   * The model settings the API served, which main used in its own copy
   * (`applyServedModelSettings`): the host uses them in its copy too.
   */
  | { document: unknown; type: "applyServedModelSettings" }
  /** Look again where macOS stands on the bundled Mac apps. */
  | { type: "lookAgainAtBundledMacApps" }
  /** All of main's state the host reads synchronously, as main has it now. */
  | { state: MainState; type: "mainState" }
  /** The fields of main's state that changed. */
  | { changed: Partial<MainState>; type: "mainStateChanged" }
  /** The app's network status changed at `at` (`noteConnection`). */
  | { at: number; connected: boolean; type: "noteConnection" }
  /**
   * A download a page an agent drives started or ended (`notePageDownload`).
   * `by` is the session the page was opened for, where main opened it for
   * one; `opening` the address asked for where the page came to nothing but
   * the file, and is not kept, with `closedTab` as the download starts where
   * the page had a tab, or was listed as one, or `keptTab`, the tab's id,
   * where it had shown something before and shows that.
   */
  | {
      by?: AgentSession;
      closedTab?: true;
      keptTab?: string;
      from: BrowserTargetId;
      id: string;
      opening?: string;
      path: string;
      state: Parameters<typeof notePageDownload>[2]["state"];
      type: "notePageDownload";
    }
  /** The blank page opened as `tabId` for the session `by` went to its first address, and is kept as the chat's (`notePageKept`). */
  | { by: AgentSession; tabId: StoreId.Tab; type: "notePageKept" }
  /**
   * A page asked for a window of its own, opened as the tab `tabId`
   * (`notePageOpenedTab`), for the session `by` where main opened the page
   * that asked for one. `noTab` where main kept it with no tab.
   */
  | {
      by?: AgentSession;
      from: BrowserTargetId;
      noTab?: true;
      tabId: string;
      type: "notePageOpenedTab";
      url: string;
    }
  /** A picker the page was refused while an agent drove it (`notePageRefusedPicker`). */
  | { from: BrowserTargetId; picker: PagePicker; type: "notePageRefusedPicker" }
  /**
   * The person used the page `targetId` (`notePersonUsedTab`). `keptOpener`
   * is the chat whose agent opened its tab as main kept it when the person
   * used it, absent for a tab not kept yet or the person's own.
   */
  | {
      keptOpener?: string;
      targetId: BrowserTargetId;
      type: "notePersonUsedTab";
    }
  /** The login shell answered: `path` is the PATH programs run with now (`programSearchPath`). */
  | { path: string; type: "programSearchPath" }
  /**
   * Guests main's browser has up: every one but its spares as a run starts,
   * then each window tab's as it attaches. `agentAt` is when an agent last
   * worked in each one, in ms, as main kept it through the runs before.
   */
  | {
      agentAt?: Map<BrowserTargetId, number>;
      targetIds: BrowserTargetId[];
      type: "registerTabGuests";
    }
  /** The computer woke from sleep: every schedule is looked at at once. */
  | { type: "scheduledChatsResume" }
  /** A window of the app came forward (`front`), or the last went behind. */
  | { front: boolean; type: "setWorkspaceInFront" }
  /** The person connected a provider that makes videos (`videoProviderConnected`). */
  | { forSession?: MediaSession; type: "videoProviderConnected" };

/** The message of `type`. */
export type InboxMessageOf<Type extends InboxMessage["type"]> = Extract<
  InboxMessage,
  { type: Type }
>;

/**
 * How main tells each message:
 *
 * - `beforeStart`: what main does with one told before the workspace
 *   started. `drop` it, or have it `wait`, applied at once by a run of the
 *   host process main has linked, before its start. So no `wait` message's
 *   handler may need the started workspace: main's answers wait for the
 *   batches before them, and the start waits for main's answers.
 * - `eachRun`: how a run that starts after another ended hears of it.
 *   `first`: it opens each run's first batch, whole. `covered`: the `first`
 *   message carries all it says. `again`: main keeps what it last told and
 *   tells it again in each run's first batch. `onStart`: main tells each run
 *   once it has started, from what main has then. `once`: only the run
 *   linked when it is told hears it, or the next where it waits for one.
 */
export interface InboxRule {
  beforeStart: "drop" | "wait";
  eachRun: "again" | "covered" | "first" | "onStart" | "once";
}

/**
 * Each message's rule (`InboxRule`). Each was a direct call into the
 * workspace, and keeps what that call did before the start:
 *
 * | Message                     | Before start | Why                                                                 |
 * | --------------------------- | ------------ | ------------------------------------------------------------------- |
 * | `accountSignedIn`           | drop         | Published to no one: no session waits on a sign-in before the start |
 * | `videoProviderConnected`    | drop         | Published to no one, as `accountSignedIn`                           |
 * | `noteConnection`            | wait         | Kept in the list of drops, which needs no workspace                 |
 * | `setWorkspaceInFront`       | wait         | Kept as whether a window is in front, which the lookers read        |
 * | `lookAgainAtBundledMacApps` | drop         | Nothing to look again at: no Mac app is looked at before the start  |
 * | `notePageDownload`          | drop         | No agent drives a page before the start, so it noted nothing        |
 * | `notePageKept`              | drop         | Main opens no page for an agent before the start                    |
 * | `notePageOpenedTab`         | drop         | No agent drives a page before the start, so it noted nothing        |
 * | `notePageRefusedPicker`     | drop         | No agent drives a page before the start, so it noted nothing        |
 * | `notePersonUsedTab`         | drop         | No agent works in a page before the start, so it noted nothing      |
 * | `programSearchPath`         | wait         | The PATH programs run with, which the start reads                   |
 * | `registerTabGuests`         | drop         | Main tells each run every guest up once it has started              |
 * | `scheduledChatsResume`      | drop         | No schedule runs before the start, so there is nothing to wake      |
 * | `applyServedAppCatalog`     | wait         | The served directory was used whether the workspace had started     |
 * | `applyServedModelSettings`  | wait         | The served settings were used whether the workspace had started     |
 * | `mainState`                 | wait         | Main's state the host reads, which it has none of until this        |
 * | `mainStateChanged`          | wait         | Changes to `mainState`, which apply only after it                   |
 *
 * A run after the first reads the PATH from its start values
 * (`hostSetup.startValues`), so `programSearchPath` is told `once`.
 */
export const INBOX = {
  accountSignedIn: { beforeStart: "drop", eachRun: "once" },
  applyServedAppCatalog: { beforeStart: "wait", eachRun: "again" },
  applyServedModelSettings: { beforeStart: "wait", eachRun: "again" },
  lookAgainAtBundledMacApps: { beforeStart: "drop", eachRun: "once" },
  mainState: { beforeStart: "wait", eachRun: "first" },
  mainStateChanged: { beforeStart: "wait", eachRun: "covered" },
  noteConnection: { beforeStart: "wait", eachRun: "again" },
  notePageDownload: { beforeStart: "drop", eachRun: "once" },
  notePageKept: { beforeStart: "drop", eachRun: "once" },
  notePageOpenedTab: { beforeStart: "drop", eachRun: "once" },
  notePageRefusedPicker: { beforeStart: "drop", eachRun: "once" },
  notePersonUsedTab: { beforeStart: "drop", eachRun: "once" },
  programSearchPath: { beforeStart: "wait", eachRun: "once" },
  registerTabGuests: { beforeStart: "drop", eachRun: "onStart" },
  scheduledChatsResume: { beforeStart: "drop", eachRun: "once" },
  setWorkspaceInFront: { beforeStart: "wait", eachRun: "again" },
  videoProviderConnected: { beforeStart: "drop", eachRun: "once" },
} as const satisfies Record<InboxMessage["type"], InboxRule>;

/**
 * A batch main posts to the host over its link: the messages told in one
 * tick, numbered `seq` from 1 in each run of the host.
 */
export interface InboxBatch {
  messages: InboxMessage[];
  seq: number;
}

/**
 * One thing the host tells main one way (`noticeLane`): the row it stands
 * for, by its dotted path (`services.browser.sleepGuest`), and the
 * arguments it was told with.
 */
export interface Notice {
  args: unknown[];
  row: string;
}

/*
 * The host's own streams, and the errors that cross.
 */

/**
 * The procedures of the host's router (`hostRouter`) that answer a stream
 * though no `live` or `events` group holds them and none is called `live`
 * (packages/workspace/AGENTS.md): every other stream is one of those, and
 * nothing else is.
 */
export const HOST_STREAMS = [
  "internal.control.start.startRecordArrivals",
  "internal.tray.view",
  "workspace.devices.notices",
  "workspace.devices.running",
] as const;

/**
 * The errors that arrive as their own class across a link: each one a
 * row main serves or a host procedure throws and a caller on the other side
 * tells apart with `instanceof` (`CROSSING_ERRORS` in `wire-error.ts`).
 * Any other error arrives as an `Error` with its name, message, own
 * properties and cause chain.
 */
export const CROSSING_ERROR_NAMES = [
  "CdpCommandTimeoutError",
  "DocumentChangedError",
  "FolderHeldUpError",
  "SignInAgainError",
  "SignInNeededError",
  "SubprocessTreeTerminationError",
  "TypedError.APICall",
  "TypedError.Conflict",
  "TypedError.FileSystem",
  "TypedError.InvalidInput",
  "TypedError.NotFound",
  "TypedError.Parse",
  "TypedError.ProviderLimitation",
  "TypedError.Storage",
  "TypedError.Unknown",
  "WorkspaceNotStartedError",
] as const;

/** The code of an `ORPCError` that carries an error as it crossed. */
export const WORKSPACE_ERROR = "WORKSPACE_ERROR";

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
