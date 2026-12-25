import { SerializedErrorSchema } from "@instrument-org/shared/exceptions";
import {
  fromWireError,
  instrumentFolderUnchosen,
  refuseChatRecordsHere,
  refuseHeldStoresHere,
  refuseWorkspaceConfigHere,
  rethrowWireErrors,
  serveConfigAsMain,
  setOutputFolderHere,
  stampInboxSeq,
  throwWireErrors,
  type WorkspaceInput,
} from "@instrument-org/workspace/electron";
import { setFileChecksHere } from "@instrument-org/workspace/workspace-files";
import {
  type ServedCallInterceptor,
  overPort,
  serveOnPort,
} from "@instrument-org/workspace/workspace-host-link";
import {
  type HostPortGrant,
  type ConfigFromMain,
  type HostClient,
  type MainServices,
  type MainState,
} from "@instrument-org/workspace/workspace-host-protocol";
import { type SupportedMessagePort } from "@orpc/client/message-port";
import ms from "ms";

import {
  bindHostRun,
  noteHostStarted,
  postedInboxSeq,
  postToHost,
  withheldChats,
} from "./workspace-host-client";
import { type AwakeTimeout, awakeTimeout } from "./awake-timeout";
import { trackRPCForStalls } from "./main-thread-stalls";
import { type HostRun } from "./workspace-host-runs";

/**
 * Readies main for the workspace's host process, before the host is forked:
 * main refuses the chats' records, the workspace's synced stores and its
 * config, which are the host's alone. What main reads itself of the
 * person's files and the output folder, for its drafts and its checks of
 * places, comes from the values it hands the workspace for them.
 */
export function prepareMainForHostProcess({
  cloudServiceOf,
  isDataless,
  outputDir,
  requestDownload,
}: Pick<
  WorkspaceInput,
  "cloudServiceOf" | "isDataless" | "outputDir" | "requestDownload"
>): void {
  refuseChatRecordsHere();
  refuseHeldStoresHere();
  refuseWorkspaceConfigHere();
  setFileChecksHere({ cloudServiceOf, isDataless, requestDownload });
  setOutputFolderHere(outputDir ?? instrumentFolderUnchosen());
}

/**
 * How long main waits for a run of the host process to link, from the fork
 * and from each run's end, before it gives up on the host: longer than the
 * supervisor's own restarts take to answer `hello` or give up.
 */
export const HOST_LINK_WAIT_MS = ms("2 minutes");

/**
 * The calls a run makes of main that wait for as long as what they watch
 * lives: the shell's whole life, a tab's until it is gone.
 */
const UNTRACKED_FOR_STALLS = new Set([
  "config.browser.whenTargetDestroyed",
  "services.shell.exited",
]);

/** A run of the host process (`HostRun`), granted ports of the kind `P`. */
type ServedRun<P> = Pick<HostRun, "run" | "start"> & {
  grant(grant: HostPortGrant, port: P): void;
};

/** A start that failed, as main reports it: with the error the workspace met, where it said one. */
function startFailure(run: number, error: unknown): Error {
  const met =
    error instanceof Error
      ? SerializedErrorSchema.safeParse(error.cause)
      : undefined;
  return new Error(`Run ${run} of the workspace process did not start`, {
    cause: met?.success ? fromWireError(met.data) : error,
  });
}

/**
 * Main's side of each run of the workspace's host process, a run at a time
 * as it answers `hello` (`linked`): main serves it the workspace config
 * `config` makes for it and main's `services` over a port of its own, each
 * answer stamped with the last inbox batch main posted the run after main's
 * state is checked again where the call may have changed it with no event
 * (`state.checkAfterAnswer`), so a change the call made is posted first;
 * grants it that port and the one main's calls to the workspace go over;
 * links it with all of main's state (`bindHostRun`),
 * and from the first run on pushes each change to that state; then starts
 * it, the first run once the launch's upgrades are done (`startRuns`), a
 * later one at once, told first the chats main keeps out of the list, and
 * notes it started (`noteHostStarted`). What a run's link held, `config`'s
 * `closed`, ends with the run or either port.
 *
 * Where no run links within `HOST_LINK_WAIT_MS` of the fork or of a run's
 * end, or a run cannot be linked, main gives up on the host (`giveUp`), so
 * nothing waits on a run that will not come. A start that fails is reported
 * to `capture`, unless its run ended first, which the supervisor tells.
 */
export function serveHostRuns<P extends SupportedMessagePort>({
  capture,
  config,
  giveUp,
  makeChannel,
  services,
  sleeps = () => 0,
  state,
}: {
  capture: (error: unknown) => void;
  /** Main's workspace config as one run is served it, for the link `closed` ends. */
  config: (closed: AbortSignal) => ConfigFromMain;
  /** Ends the host and starts no other for the rest of the app's run (`HostSupervisor.giveUp`). */
  giveUp: (reason: string, why: string) => void;
  makeChannel: () => { port1: P; port2: P };
  services: MainServices;
  /**
   * How many times the computer has gone to sleep so far: a wait for a run
   * to link that it slept through waits again (`awakeTimeout`).
   */
  sleeps?: () => number;
  state: {
    /** Pushes what changed of main's state with no event to say so (`checkMainStateAfterAnswer`). */
    checkAfterAnswer: ServedCallInterceptor;
    /** Hands `push` each change to main's state; answers the stop (`pushMainStateChanges`). */
    changes: (push: (changed: Partial<MainState>) => void) => () => void;
    /** All of main's state the host reads synchronously (`fullMainState`). */
    full: () => MainState;
  };
}) {
  /** What each run's link held, by run, until the run ends. */
  const links = new Map<number, AbortController>();
  /** Runs waiting for the launch's upgrades before their start. */
  const waitingToStart = new Set<() => void>();
  let mayStart = false;
  let pushing = false;
  let linkWatch: AwakeTimeout | undefined;
  let settleFirstStart: (started: boolean) => void = () => undefined;
  const waitForFirstStart = () =>
    new Promise<boolean>((resolve) => {
      settleFirstStart = resolve;
    });
  let firstStart = waitForFirstStart();

  const watchForLink = () => {
    linkWatch?.clear();
    linkWatch = awakeTimeout(
      () => {
        giveUp("link-timeout", `linked no run in ${ms(HOST_LINK_WAIT_MS)}`);
      },
      HOST_LINK_WAIT_MS,
      sleeps,
    );
  };
  watchForLink();

  /** Serves run `run` and links it (`bindHostRun`); answers the link's client, or none where it failed. */
  const link = async (
    run: ServedRun<P>,
    closing: AbortController,
  ): Promise<HostClient | undefined> => {
    try {
      const toMain = makeChannel();
      const served = serveOnPort(
        serveConfigAsMain(config(closing.signal), services),
        toMain.port1,
        {},
        {
          interceptors: [
            // Named in the stall log under `host.`, apart from a window's
            // calls of main's own routes. A call that waits out the whole
            // life of what it watches would be in flight across every
            // stall, so those are left out.
            ({ next, path }) =>
              UNTRACKED_FOR_STALLS.has(path.join("."))
                ? next()
                : trackRPCForStalls({ next, path: ["host", ...path] }),
            // Outside `throwWireErrors`, so an error is stamped as the
            // `ORPCError` that carries it.
            stampInboxSeq(() => postedInboxSeq(run.run)),
            throwWireErrors,
            state.checkAfterAnswer,
          ],
        },
      );
      run.grant({ name: "main", t: "port" }, toMain.port2);
      const toHost = makeChannel();
      const { client, closed } = overPort<HostClient>(toHost.port1, {
        interceptors: [rethrowWireErrors],
      });
      run.grant({ name: "host", t: "port" }, toHost.port2);
      for (const signal of [served.closed, closed]) {
        signal.addEventListener(
          "abort",
          () => {
            closing.abort();
          },
          { once: true },
        );
      }
      if (!pushing) {
        pushing = true;
        // Posted in the tick each change is made in, so an answer main gives
        // after it is stamped with the batch that carries it.
        state.changes((changed) => {
          postToHost({ changed, type: "mainStateChanged" });
        });
      }
      await bindHostRun({
        client,
        closed: closing.signal,
        run: run.run,
        state: state.full(),
      });
      return client;
    } catch (error) {
      capture(error);
      giveUp("link-failed", `could not be linked: ${String(error)}`);
      return undefined;
    }
  };

  /** Starts run `run` once it may, then notes it started. */
  const start = async (
    run: ServedRun<P>,
    closing: AbortController,
    client: HostClient,
  ) => {
    const closed = () => closing.signal.aborted;
    try {
      if (!mayStart) {
        await new Promise<void>((resolve) => {
          waitingToStart.add(resolve);
        });
      }
      // A run holds them in its memory alone, so each is told them before
      // its start: one that followed the run the launch's upgrades told
      // never heard them.
      const folders = withheldChats();
      if (folders.length > 0 && !closed()) {
        await client.internal.control.bootMigrations.withholdChats({
          folders,
        });
      }
    } catch (error) {
      if (!closed()) {
        capture(error);
        giveUp("start-failed", `could not be started: ${String(error)}`);
      }
      return;
    }
    if (closed()) {
      return;
    }
    try {
      await run.start();
    } catch (error) {
      if (!closed()) {
        capture(startFailure(run.run, error));
      }
      return;
    }
    noteHostStarted(run.run);
    settleFirstStart(true);
  };

  return {
    /** Run `run` ended: what its link held goes, and the next run is waited for. */
    ended(run: number): void {
      links.get(run)?.abort();
      links.delete(run);
      watchForLink();
    },
    /** Run `run` answered `hello`: serves it, links it, and starts it once it may. */
    async linked(run: ServedRun<P>): Promise<void> {
      linkWatch?.clear();
      const closing = new AbortController();
      links.set(run.run, closing);
      const client = await link(run, closing);
      if (client) {
        await start(run, closing, client);
      }
    },
    /**
     * Lets the first run start, once the launch's upgrades are done.
     * Settles with true once a run has started, or with false once the host
     * stopped for good before one did (since `expectRuns`, where called).
     */
    startRuns(): Promise<boolean> {
      mayStart = true;
      for (const release of waitingToStart) {
        release();
      }
      waitingToStart.clear();
      return firstStart;
    },
    /** No run follows. */
    stoppedForGood(): void {
      linkWatch?.clear();
      settleFirstStart(false);
    },
    /**
     * The host is started afresh after it stopped for good: its next run
     * is waited for again and starts as a launch's first does, once
     * `startRuns` lets it after the upgrades are made in it.
     */
    expectRuns(): void {
      mayStart = false;
      firstStart = waitForFirstStart();
      watchForLink();
    },
  };
}
