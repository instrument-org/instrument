import { WorkspaceNotStartedError } from "@instrument-org/workspace/workspace-host-main";
import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";
import {
  type MainState,
  type HostClient,
} from "@instrument-org/workspace/workspace-host-protocol";
import { createORPCClient } from "@orpc/client";
import ms from "ms";

import { refuseHostLoop } from "./host-loops";
import {
  currentRun,
  forgetRuns,
  type LinkedRun,
  linkRun,
  startLinkedRun,
} from "./tell-host";
import {
  HOST_HELLO_WAIT_MS,
  LONGEST_RESTART_DELAY_MS,
} from "./workspace-host-supervisor";
import { emitHostStarted, onHostStoppedForGood } from "./workspace-host-runs";

/**
 * Thrown by a call to the workspace made before it started: the workspace
 * package's own class, so it also arrives as itself from the host process.
 */
export { WorkspaceNotStartedError };

/**
 * Whether `error` is what a call to the workspace meets where no workspace
 * answers it: made before a run of its host process started, once its runs
 * have stopped for good, or where none started in time
 * (`WorkspaceNotStartedError`), or in flight on a run that ended
 * (`LinkClosedError`).
 */
export function isWorkspaceNotStarted(error: unknown): boolean {
  return (
    error instanceof WorkspaceNotStartedError ||
    error instanceof LinkClosedError
  );
}

/** Who waits for a run of the host process to start (`whenHostReady`). */
const startWaiters = new Set<() => void>();

/** Wakes every `whenHostReady` waiting for a run to start. */
function wakeStartWaiters(): void {
  for (const wake of startWaiters) {
    wake();
  }
  startWaiters.clear();
}

/**
 * How long a call through `hostClient()` made between two runs of the host
 * process waits for the next run to start before it fails with
 * `WorkspaceNotStartedError`: the supervisor's longest wait before a
 * restart, the restarted run's whole wait for hello, which a slow
 * computer's load can take much of, and time for its start.
 */
export const HOST_RUN_WAIT_MS =
  LONGEST_RESTART_DELAY_MS + HOST_HELLO_WAIT_MS + ms("15 seconds");

/** Whether a run of the host process has started since launch. */
let hostStartedOnce = false;
/** Whether main has started the workspace's host this run (`expectHostRuns`). */
let hostExpected = false;
/**
 * Whether no run of the host process follows: the supervisor stopped
 * starting it for the rest of the app's run, or the quit stopped main
 * reaching it (`stopHost`).
 */
let hostStoppedForGood = false;
/** Who waits for a run to start, each handed none once no run follows. */
const runWaiters = new Set<(run: LinkedRun | undefined) => void>();

/**
 * The run that has started, once one has: at once where one has, else when
 * one does. Fails with `signal`'s reason where it
 * aborts first, and with `WorkspaceNotStartedError` after `waitMs` where
 * given, or at once where no run follows (`onHostStoppedForGood`).
 */
async function whenRunStarted({
  signal,
  waitMs,
}: {
  signal?: AbortSignal;
  waitMs?: number;
}): Promise<LinkedRun> {
  const now = currentRun();
  if (now) {
    return now;
  }
  signal?.throwIfAborted();
  if (hostStoppedForGood) {
    throw new WorkspaceNotStartedError();
  }
  const reached = await new Promise<LinkedRun | undefined>((resolve) => {
    const settle = (run: LinkedRun | undefined) => {
      runWaiters.delete(settle);
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(run);
    };
    const onAbort = () => {
      settle(undefined);
    };
    const timer =
      waitMs === undefined
        ? undefined
        : setTimeout(() => {
            settle(undefined);
          }, waitMs);
    runWaiters.add(settle);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  if (reached) {
    return reached;
  }
  signal?.throwIfAborted();
  throw new WorkspaceNotStartedError();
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
      refuseHostLoop(path.join("."));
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

/**
 * The started run's workspace, a call made between runs waiting for the
 * next. One made before the first run started waits for it as long as it
 * takes: the supervisor bounds the first start and says when no run
 * follows.
 */
const startedRunClient = clientOfRun((signal) =>
  whenRunStarted({
    signal,
    waitMs: hostStartedOnce ? HOST_RUN_WAIT_MS : undefined,
  }),
);

/** Each run's own client (`clientOfOneRun`), one for the run's life. */
const oneRunClients = new WeakMap<LinkedRun, HostClient>();

/** The workspace in `run` alone: a call made once it has ended fails. */
function clientOfOneRun(run: LinkedRun): HostClient {
  const client =
    oneRunClients.get(run) ?? clientOfRun(() => Promise.resolve(run));
  oneRunClients.set(run, client);
  return client;
}

/** No run follows: every call waiting for one, and each one after, fails at once. */
function stopWaitingForRuns(): void {
  hostStoppedForGood = true;
  for (const take of runWaiters) {
    take(undefined);
  }
}

onHostStoppedForGood(stopWaitingForRuns);

/**
 * Links main to run `run` of the host process over `client`, the
 * connection main's own calls and subscribers use, and posts its first
 * inbox batch (`linkRun`). `hostClient()` and `whenHostReady()` reach it
 * once it has started (`noteHostStarted`). Settles, never failing, once the run has
 * answered that first batch or posting it failed: a round trip over
 * `client`, after which the run has every port main granted it before.
 */
export function bindHostRun(link: {
  client: HostClient;
  closed: AbortSignal;
  run: number;
  state: MainState;
}): Promise<void> {
  return linkRun(link);
}

/**
 * The host process answered control `start` for run `run`: calls through
 * `hostClient()` and `whenHostReady()` reach it from now until it ends, and
 * `onHostStarted` listeners hear of it.
 */
export function noteHostStarted(run: number): void {
  const started = startLinkedRun(run);
  if (!started) {
    return;
  }
  hostStartedOnce = true;
  for (const take of runWaiters) {
    take(started);
  }
  wakeStartWaiters();
  emitHostStarted(run);
}

/**
 * Main is about to start the workspace's host, at the launch or afresh after
 * it stopped for good: from now on a call through `hostClient()` made before
 * the next run starts waits for that run, as the windows' own calls to it
 * wait for their port, so the launch can put its windows up while the host
 * starts.
 */
export function expectHostRuns(): void {
  hostExpected = true;
  hostStoppedForGood = false;
}

/**
 * The running workspace, in its host process; throws
 * `WorkspaceNotStartedError` where main has not started the host
 * (`expectHostRuns`), as before setup places the workspace. A call made
 * before the first run started waits for it, and once one has, a call made
 * between runs waits for the next to start (`HOST_RUN_WAIT_MS`); either
 * fails at once where no run follows, and one in flight on a run that ends
 * fails (`isWorkspaceNotStarted` tells each apart).
 */
export function hostClient(): HostClient {
  if (!hostStartedOnce && !hostExpected) {
    throw new WorkspaceNotStartedError();
  }
  return startedRunClient;
}

/**
 * The workspace running now, for a call that is not worth waiting for the
 * next run: as `hostClient()`, but it throws `WorkspaceNotStartedError`
 * between runs, and a call in flight on a run that ends fails with
 * `LinkClosedError`.
 */
export function hostClientNow(): HostClient {
  const started = currentRun();
  if (!started) {
    throw new WorkspaceNotStartedError();
  }
  return clientOfOneRun(started);
}

/**
 * The run of the workspace to put questions to, waiting for one to start as
 * a call through `hostClient()` does, for a caller that limits how long the
 * answers may take and not that wait. In an object, since awaiting an oRPC
 * client looks for a `then` on it.
 */
export async function startedHost(): Promise<{ client: HostClient }> {
  if (!hostStartedOnce && !hostExpected) {
    throw new WorkspaceNotStartedError();
  }
  const run = await whenRunStarted({
    waitMs: hostStartedOnce ? HOST_RUN_WAIT_MS : undefined,
  });
  return { client: clientOfOneRun(run) };
}

/**
 * Whether `error` is a call's run ending under it (`LinkClosedError`), or
 * was thrown for one (its `cause`, as `timeBootStep` gives it).
 */
export function runEndedUnder(error: unknown): boolean {
  for (let at = error; at instanceof Error; at = at.cause) {
    if (at instanceof LinkClosedError) {
      return true;
    }
  }
  return false;
}

/**
 * Makes `call`, idempotent and through `hostClient()`, and once more where
 * the run it reached ended under it (`runEndedUnder`), which then reaches
 * the next run to start.
 */
export async function againOnNextRun<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (!runEndedUnder(error)) {
      throw error;
    }
    return call();
  }
}

/**
 * The last of the quit before the app exits: main stops reaching the
 * workspace, whose host process's own end the quit sees to. No run is
 * linked or started from here, and a call waiting for one fails at once.
 */
export function stopHost(): void {
  forgetRuns();
  stopWaitingForRuns();
}

/**
 * Settles once a run of the workspace's host process has started: with the
 * run's own client, which fails once that run ends, after which this
 * settles with the next run's, and the run's number. The number is what
 * tells one run from another: each await of an oRPC client hands on a proxy
 * of its own, so no two clients are equal, even of one run.
 */
export async function whenHostReady(): Promise<{
  client: HostClient;
  run: number;
}> {
  for (;;) {
    const started = currentRun();
    if (started) {
      return { client: clientOfOneRun(started), run: started.run };
    }
    refuseHostLoop("its start");
    await new Promise<void>((resolve) => {
      startWaiters.add(resolve);
    });
  }
}
