import createHtmlToMarkdownWorker from "@instrument-org/workspace/html-to-markdown-worker?nodeWorker";
import {
  type BashWorkerFactory,
  type CopierClient,
  type HostClient,
  hostClientInProcess,
  type InboxBatch,
  type InboxMessage,
  inboxBeforeStart,
  installRecordsCopier,
  type MainState,
  registerInstalledApps,
  setBashWorkerFactory,
  setHtmlToMarkdownWorkerFactory,
  startWorkspaceActor,
  warmBashWorker,
  type WorkspaceActorRef,
  type WorkspaceInput,
  WorkspaceNotStartedError,
  type WorkspaceRPCContext,
} from "@instrument-org/workspace/electron";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import { createORPCClient } from "@orpc/client";
import ms from "ms";

import { timeBootStep } from "./boot-timing";
import { captureServerException } from "./capture-server-exception";
import {
  emitHostStarted,
  onHostEnd,
  onHostStoppedForGood,
} from "./workspace-host-runs";

/**
 * Thrown by a call to the workspace made before it started: the workspace
 * package's own class, so it also arrives as itself from the host process.
 */
export { WorkspaceNotStartedError };

/**
 * Whether `error` is what a call to the workspace meets where no workspace
 * answers it: made before it started (`WorkspaceNotStartedError`), in the
 * host process once its runs have stopped for good or none started in
 * time, or in flight on a run that ended (`LinkClosedError`).
 */
export function isWorkspaceNotStarted(error: unknown): boolean {
  return (
    error instanceof WorkspaceNotStartedError ||
    error instanceof LinkClosedError
  );
}

let bound: WorkspaceRPCContext | undefined;
let client: HostClient | undefined;
/** Who waits for the workspace to start (`whenHostReady`), in this process or in a run of its host process. */
const startWaiters = new Set<() => void>();

/** Wakes every `whenHostReady` waiting for the workspace to start. */
function wakeStartWaiters(): void {
  for (const wake of startWaiters) {
    wake();
  }
  startWaiters.clear();
}

/**
 * Connects main to the workspace it started, once its actor is up. Every
 * call main makes to the running workspace goes through the client this
 * makes, which reaches it in this process. A start asked for again after
 * one that failed (`startWorkspace`) binds the workspace it started.
 */
export function bindHost(context: WorkspaceRPCContext): void {
  bound = context;
  client = hostClientInProcess(context);
  wakeStartWaiters();
}

/**
 * How long a call through `hostClient()` made between two runs of the host
 * process waits for the next run to start before it fails with
 * `WorkspaceNotStartedError`.
 */
export const HOST_RUN_WAIT_MS = ms("10 seconds");

/** A run of the host process main has linked (`bindHostRun`). */
interface LinkedRun {
  client: HostClient;
  closed: AbortSignal;
  /** The batch of messages told this tick, numbered already and posted at the tick's end. */
  gathering?: InboxBatch;
  run: number;
  /** The number of the last inbox batch main posted to this run, from 1. */
  seq: number;
}

/** Whether main reaches the workspace in its host process (`reachHostProcess`). */
let inHostProcess = false;
let linkedRun: LinkedRun | undefined;
let startedRun: LinkedRun | undefined;
/** Whether a run of the host process has started since launch. */
let hostStartedOnce = false;
/**
 * Whether no run of the host process follows: the supervisor stopped
 * starting it for the rest of the app's run, or the quit stopped main
 * reaching it (`stopHost`).
 */
let hostStoppedForGood = false;
/** Who waits for a run to link or to start; `take` hands them none once no run follows. */
const runWaiters = new Set<{
  take: (run: LinkedRun | undefined) => void;
  until: "linked" | "started";
}>();

/**
 * Has main reach the workspace in its host process from now on, a run at a
 * time (`bindHostRun`), in place of in this process (`startHost`). Called
 * as the Workspace Process flag is read, before the host is forked.
 */
export function reachHostProcess(): void {
  inHostProcess = true;
}

/** Whether main reaches the workspace in its host process (`reachHostProcess`). */
export function isInHostProcess(): boolean {
  return inHostProcess;
}

/**
 * The run that has linked or started (`until`), once one has: at once
 * where one has, else when one does. Fails with `signal`'s reason where it
 * aborts first, and with `WorkspaceNotStartedError` after `waitMs` where
 * given, or at once where no run follows (`onHostStoppedForGood`).
 */
async function whenRun(
  until: "linked" | "started",
  { signal, waitMs }: { signal?: AbortSignal; waitMs?: number } = {},
): Promise<LinkedRun> {
  const now = until === "linked" ? linkedRun : startedRun;
  if (now) {
    return now;
  }
  signal?.throwIfAborted();
  if (hostStoppedForGood) {
    throw new WorkspaceNotStartedError();
  }
  const reached = await new Promise<LinkedRun | undefined>((resolve) => {
    const settle = (run: LinkedRun | undefined) => {
      runWaiters.delete(waiter);
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(run);
    };
    const waiter = { take: settle, until };
    const onAbort = () => {
      settle(undefined);
    };
    const timer =
      waitMs === undefined
        ? undefined
        : setTimeout(() => {
            settle(undefined);
          }, waitMs);
    runWaiters.add(waiter);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  if (reached) {
    return reached;
  }
  signal?.throwIfAborted();
  throw new WorkspaceNotStartedError();
}

/** Hands `run` to everyone waiting for a run to reach `until`. */
function wakeRunWaiters(until: "linked" | "started", run: LinkedRun): void {
  for (const waiter of runWaiters) {
    if (waiter.until === until) {
      waiter.take(run);
    }
  }
}

/**
 * A client of the workspace whose every call goes to the run `reach`
 * answers when the call is made, so a call made between runs reaches the
 * next.
 */
function clientOfRun(
  reach: (signal: AbortSignal | undefined) => Promise<LinkedRun>,
): HostClient {
  return createORPCClient<HostClient>({
    call: async (path, input, options) => {
      const run = await reach(options.signal);
      // oRPC's client is a proxy that answers every name along a path, and
      // a procedure at its end.
      const procedure = path.reduce<unknown>(
        (node, key) => Reflect.get(node as object, key),
        run.client,
      );
      return (
        procedure as (input: unknown, options: unknown) => Promise<unknown>
      )(input, options);
    },
  });
}

/** The started run's workspace, a call made between runs waiting for the next. */
const startedRunClient = clientOfRun((signal) =>
  whenRun("started", { signal, waitMs: HOST_RUN_WAIT_MS }),
);

/** The linked run's control group, a call made before a run links waiting for one. */
const linkedRunControl = clientOfRun((signal) => whenRun("linked", { signal }))
  .internal.control;

/**
 * Messages a run's first batch sends whole (`mainState`) or again from
 * what main last told (`toldAgainEachRun`), so one told while no run is
 * linked is not kept for the next.
 */
const SENT_IN_FIRST_BATCH = new Set<InboxMessage["type"]>([
  "applyServedAppCatalog",
  "mainState",
  "mainStateChanged",
  "noteConnection",
  "setWorkspaceInFront",
]);

/**
 * Changes of the network's status kept to tell each run again: twice the
 * drops the workspace keeps (`connection-drops.ts`), a start and an end
 * each.
 */
const CONNECTION_NOTES_KEPT = 200;

let inFront: Extract<InboxMessage, { type: "setWorkspaceInFront" }> | undefined;
const connectionNotes: Extract<InboxMessage, { type: "noteConnection" }>[] = [];
let servedCatalog:
  | Extract<InboxMessage, { type: "applyServedAppCatalog" }>
  | undefined;

/** Keeps what a run of the host process needs told again from `message`. */
function rememberForRuns(message: InboxMessage): void {
  switch (message.type) {
    case "applyServedAppCatalog": {
      servedCatalog = message;
      return;
    }
    case "noteConnection": {
      if (connectionNotes.at(-1)?.connected === message.connected) {
        return;
      }
      connectionNotes.push(message);
      if (connectionNotes.length > CONNECTION_NOTES_KEPT) {
        connectionNotes.shift();
      }
      return;
    }
    case "setWorkspaceInFront": {
      inFront = message;
      return;
    }
    default:
  }
}

/**
 * What main told the workspace that lives in the host's memory, told again
 * to each run: whether a window is in front, the network's changes, and
 * the app catalog our API served.
 */
function toldAgainEachRun(): InboxMessage[] {
  return [
    ...(inFront ? [inFront] : []),
    ...connectionNotes,
    ...(servedCatalog ? [servedCatalog] : []),
  ];
}

/** Messages told while no run was linked that wait for the next. */
const waitingForRun: InboxMessage[] = [];

/**
 * Posts `batch` to `run`; where it fails, posts its number again empty,
 * since the host holds every later batch until it has it. Settles, never
 * failing, once the host has answered the first post or it failed.
 */
function sendBatch(run: LinkedRun, batch: InboxBatch): Promise<void> {
  const failed = (error: unknown) => {
    if (!run.closed.aborted) {
      captureServerException(error);
    }
  };
  return run.client.internal.inbox.post(batch).catch((error: unknown) => {
    failed(error);
    if (!run.closed.aborted) {
      run.client.internal.inbox
        .post({ messages: [], seq: batch.seq })
        .catch(failed);
    }
  });
}

/** Tells `message` to the linked run in this tick's batch. */
function gatherForRun(run: LinkedRun, message: InboxMessage): void {
  if (run.gathering) {
    run.gathering.messages.push(message);
    return;
  }
  run.seq += 1;
  const batch: InboxBatch = { messages: [message], seq: run.seq };
  run.gathering = batch;
  queueMicrotask(() => {
    run.gathering = undefined;
    void sendBatch(run, batch);
  });
}

/**
 * Tells the host process `message`: in this tick's batch to the linked
 * run, where `inboxBeforeStart` would not drop it before the run started.
 * Told while no run is linked, it waits for the next unless the next
 * run's first batch sends it anyway (`SENT_IN_FIRST_BATCH`).
 */
function tellHostRun(message: InboxMessage): void {
  const drops = inboxBeforeStart[message.type] === "drop";
  if (!linkedRun) {
    if (!drops && !SENT_IN_FIRST_BATCH.has(message.type)) {
      waitingForRun.push(message);
    }
    return;
  }
  if (drops && startedRun !== linkedRun) {
    return;
  }
  gatherForRun(linkedRun, message);
}

/** Forgets run `run` as linked and as started, once it has ended. */
function endHostRun(run: number): void {
  if (startedRun?.run === run) {
    startedRun = undefined;
  }
  if (linkedRun?.run === run) {
    linkedRun = undefined;
  }
}

onHostEnd(({ run }) => {
  endHostRun(run);
});

/** No run follows: every call waiting for one, and each one after, fails at once. */
function stopWaitingForRuns(): void {
  hostStoppedForGood = true;
  for (const waiter of runWaiters) {
    waiter.take(undefined);
  }
}

onHostStoppedForGood(stopWaitingForRuns);

/**
 * Links main to run `run` of the host process over `client`, the
 * connection main's own calls and subscribers use, until `closed` fires or
 * the run ends (`onHostEnd`). Posts the run's first inbox batch at once:
 * `state`, all of main's state the host reads synchronously as main has it
 * now (`fullMainState`), what the workspace keeps in memory that main told
 * it before (which window is in front, the network's changes, the served
 * app catalog), then what waited for a run. From here calls through
 * `hostControl()` reach this run; `hostClient()` and `whenHostReady()`
 * reach it once it has started (`noteHostStarted`). Settles, never failing,
 * once the run has answered that first batch or posting it failed: a
 * round trip over `client`, after which the run has every port main
 * granted it before.
 */
export function bindHostRun({
  client: runClient,
  closed,
  run,
  state,
}: {
  client: HostClient;
  closed: AbortSignal;
  run: number;
  state: MainState;
}): Promise<void> {
  const linking: LinkedRun = { client: runClient, closed, run, seq: 1 };
  if (startedRun && startedRun.run !== run) {
    startedRun = undefined;
  }
  linkedRun = linking;
  closed.addEventListener(
    "abort",
    () => {
      endHostRun(run);
    },
    { once: true },
  );
  const firstBatch = sendBatch(linking, {
    messages: [
      { state, type: "mainState" },
      ...toldAgainEachRun(),
      ...waitingForRun.splice(0),
    ],
    seq: 1,
  });
  wakeRunWaiters("linked", linking);
  return firstBatch;
}

/**
 * The host process answered control `start` for run `run`: calls through
 * `hostClient()` and `whenHostReady()` reach it from now until it ends, and
 * `onHostStarted` listeners hear of it.
 */
export function noteHostStarted(run: number): void {
  if (linkedRun?.run !== run) {
    return;
  }
  startedRun = linkedRun;
  hostStartedOnce = true;
  wakeRunWaiters("started", linkedRun);
  wakeStartWaiters();
  emitHostStarted(run);
}

/**
 * Whether a run of the host process has started and not ended, so a message
 * told now reaches it whatever `inboxBeforeStart` says of its type.
 */
export function isHostRunStarted(): boolean {
  return startedRun !== undefined;
}

/**
 * The number of the last inbox batch main posted to run `run`, which each
 * answer main gives that run is stamped with (`stampInboxSeq`); 0 where it
 * is not the linked run.
 */
export function postedInboxSeq(run: number): number {
  return linkedRun?.run === run ? linkedRun.seq : 0;
}

/**
 * The context of the workspace running in this process, for main's own
 * handler of the windows' workspace calls (`startRun`); throws
 * `WorkspaceNotStartedError` before it started.
 */
export function hostContext(): WorkspaceRPCContext {
  if (!bound) {
    throw new WorkspaceNotStartedError();
  }
  return bound;
}

/**
 * The running workspace; throws `WorkspaceNotStartedError` before it
 * started. In the host process, once a run has started, a call made
 * between runs waits for the next to start (`HOST_RUN_WAIT_MS`), or fails
 * at once where no run follows, and one in flight on a run that ends fails
 * (`isWorkspaceNotStarted` tells each apart).
 */
export function hostClient(): HostClient {
  if (inHostProcess) {
    if (!hostStartedOnce) {
      throw new WorkspaceNotStartedError();
    }
    return startedRunClient;
  }
  if (!client) {
    throw new WorkspaceNotStartedError();
  }
  return client;
}

/**
 * The workspace running now, for a call that is not worth waiting for the
 * next run: as `hostClient()`, but in the host process it throws
 * `WorkspaceNotStartedError` between runs, and a call in flight on a run
 * that ends fails with `LinkClosedError`.
 */
export function hostClientNow(): HostClient {
  if (inHostProcess) {
    if (!startedRun) {
      throw new WorkspaceNotStartedError();
    }
    return startedRun.client;
  }
  return hostClient();
}

/**
 * What a call made before the workspace started reaches in place of its
 * context: reading either throws `WorkspaceNotStartedError`.
 */
const notStarted: WorkspaceRPCContext = {
  get workspaceConfig(): never {
    throw new WorkspaceNotStartedError();
  },
  get workspaceRef(): never {
    throw new WorkspaceNotStartedError();
  },
};

let beforeStart: HostClient | undefined;

/**
 * The host's control group (`internal.control`): starting the workspace and
 * its boot migrations, which answer from before the workspace has started.
 * A call that needs the running workspace before then throws
 * `WorkspaceNotStartedError`. In the host process each call goes to the
 * linked run, waiting for one to link.
 */
export function hostControl(): HostClient["internal"]["control"] {
  if (inHostProcess) {
    return linkedRunControl;
  }
  return (client ?? (beforeStart ??= hostClientInProcess(notStarted))).internal
    .control;
}

/** The chat folders main last asked the workspace to keep out of its chat list. */
let withheld: string[] = [];

/**
 * Keeps the chat folders named out of the workspace's chat list, as the
 * launch's upgrades ask (`bootMigrations.withholdChats`). A run of the host
 * process holds them in its memory alone, so they are kept here too, for
 * each run after the first to be told before its start (`withheldChats`).
 */
export function withholdChats(folders: string[]): Promise<void> {
  withheld = folders;
  return hostControl().bootMigrations.withholdChats({ folders });
}

/** The chat folders the workspace keeps out of its chat list, as main last asked (`withholdChats`). */
export function withheldChats(): string[] {
  return withheld;
}

/**
 * Hands the workspace the records copier main started, before anything
 * opens a chat or a synced store: what the workspace writes in the local
 * copy reaches the workspace folder through it.
 */
export function installHostRecordsCopier(copier: CopierClient): void {
  installRecordsCopier(copier);
}

/**
 * Hands the workspace the way to start the agent's shell in a process of
 * its own (`startProcess`, which main forks), and starts it ahead of the
 * first command where the shell runs in one.
 */
export function startHostShell(startProcess: BashWorkerFactory): void {
  setBashWorkerFactory(startProcess);
  warmBashWorker();
}

/**
 * Starts the workspace in this process and connects main to it
 * (`bindHost`): the html-to-markdown thread and the finder of installed
 * apps it uses, then the workspace itself (`startWorkspaceActor`), on the
 * input `buildInput` makes once its chat index is read from `chatsDir`.
 * Throws, reported, where the actor fails to start.
 */
export async function startHost({
  buildInput,
  chatsDir,
  findInstalledApps,
}: {
  buildInput: () => WorkspaceInput;
  chatsDir: string;
  findInstalledApps: (bundleIds: string[]) => Promise<ReadonlySet<string>>;
}) {
  // Pages web_fetch reads turn into Markdown in a thread, under a time limit.
  setHtmlToMarkdownWorkerFactory(createHtmlToMarkdownWorker);
  registerInstalledApps(findInstalledApps);
  const context = await startWorkspaceActor({
    buildInput,
    captureException: captureServerException,
    chatsDir,
    timeStep: timeBootStep,
  });
  started = context.workspaceRef;
  bindHost(context);
}

let started: WorkspaceActorRef | undefined;

/**
 * The last of the quit before the app exits: stops the workspace's actor
 * `startHost` started in this process, where one did. In the host process,
 * whose own end the quit sees to, main stops reaching the workspace: no
 * run is linked or started from here, and a call waiting for one fails at
 * once.
 */
export function stopHost(): void {
  if (inHostProcess) {
    linkedRun = undefined;
    startedRun = undefined;
    stopWaitingForRuns();
    return;
  }
  started?.stop();
}

/**
 * Settles with the running workspace once it has started: in the host
 * process, with the started run's own client, which fails once that run
 * ends, after which this settles with the next run's.
 */
export async function whenHostReady(): Promise<HostClient> {
  for (;;) {
    const ready = inHostProcess ? startedRun?.client : client;
    if (ready) {
      return ready;
    }
    await new Promise<void>((resolve) => {
      startWaiters.add(resolve);
    });
  }
}

const waiting: InboxMessage[] = [];
let flushQueued = false;
let posting = Promise.resolve();

/**
 * Tells the running workspace something one way. Messages told in one tick
 * go together, and each batch after the one before it, so the workspace
 * applies them in the order they were told. One told before it started
 * waits for it or is dropped, as `inboxBeforeStart` says of its type. In
 * the host process each run's batches are numbered from 1, and the host
 * applies them in that order (`tellHostRun`).
 */
export function postToHost(message: InboxMessage): void {
  rememberForRuns(message);
  if (inHostProcess) {
    tellHostRun(message);
    return;
  }
  if (!client && inboxBeforeStart[message.type] === "drop") {
    return;
  }
  waiting.push(message);
  if (flushQueued) {
    return;
  }
  flushQueued = true;
  queueMicrotask(() => {
    flushQueued = false;
    const batch = waiting.splice(0);
    posting = posting
      .then(async () => {
        const host = await whenHostReady();
        if (inHostProcess) {
          // Told before main used the host process: what each run's first
          // batch does not send again goes to the run like any other.
          for (const told of batch) {
            if (!SENT_IN_FIRST_BATCH.has(told.type)) {
              tellHostRun(told);
            }
          }
          return;
        }
        await host.internal.inbox.post(batch);
      })
      .catch((error: unknown) => {
        captureServerException(error);
      });
  });
}
